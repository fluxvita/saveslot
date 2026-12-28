// Members in the tenant's log (03-data-model/01-objects "Members"; 09-event-format §5.3;
// 02-architecture §4 `registerMember`, `revokeOnAccountDeletion`): registering, changing and
// revoking them, the connections they issue, each stop condition of `apply`, and the log replayed
// and imported. Fictional IDs and names.

import {
  ApplyError,
  actorsAsOf,
  actorsNow,
  appendImportEvent,
  appendOperation,
  applyEvents,
  changeConnectionSlots,
  changeMember,
  createOpsContext,
  createTenant,
  eventsOf,
  issueConnection,
  KERNEL_TABLES,
  listConnections,
  OpsError,
  type ReadTx,
  readEvents,
  readTail,
  registerMember,
  removeSlot,
  renameMember,
  revokeConnection,
  revokeMember,
  revokeOnAccountDeletion,
  schemaDraft,
  type TenantStore,
  verifyLog,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const M = `mb_${"3".repeat(26)}` as never;
const N = `mb_${"4".repeat(26)}` as never;
const NOBODY = `ci_${"5".repeat(26)}`;
const RULESET = 1;

let minute = 0;
const nextNow = () =>
  `2026-11-10T${String(Math.floor(++minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = (actor: string, trigger: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: nextNow(),
    confirmation: null,
  } as never);
const anchor = scratchAnchorStore();

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof OpsError) return { code: e.code, message: e.message, ...e.detail };
    throw e;
  }
  return "accepted";
};

let main: ReusableStore;
let replica: ReusableStore;
let store: TenantStore;
let health: string;
let gym: string;

beforeAll(async () => {
  main = await openReusable("saveslot-members-");
  replica = await openReusable("saveslot-members-replica-");
}, T);
afterAll(async () => {
  await main?.close();
  await replica?.close();
}, T);

async function slot(name: string): Promise<string> {
  const r = (await schemaDraft(store, ctx(USER), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "runs",
          kind: "base",
          description: "one row each",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  return r.slot_id;
}

beforeEach(async () => {
  minute = 0;
  await main.reset();
  store = main.store;
  await createTenant(store, ctx(USER));
  health = await slot("health");
  gym = await slot("gym");
}, T);

const tail = () => store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const eventsAfter = async (seq: number) => {
  const last = await tail();
  return store.read((tx) => readEvents(tx, seq + 1, last));
};
const register = (o: { id?: never; label?: string; connect?: boolean; slots?: string[] } = {}) =>
  registerMember(store, ctx(USER), {
    id: o.id ?? M,
    label: o.label ?? "Alex",
    connect: o.connect ?? false,
    ...(o.slots === undefined ? {} : { slots: o.slots as never }),
  });
const issue = (actor: string, name: string, o: object = {}) =>
  issueConnection(store, ctx(actor), { name, via: "token", ...o } as never);
const stateOf = async (id: string) =>
  (
    await store.read((tx) =>
      tx.query<{ state: string }>("SELECT state FROM principals WHERE id = $1", [id]),
    )
  ).rows[0]?.state;

/** Every row of every materialized table, in a fixed order. */
async function materialized(tx: ReadTx): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of KERNEL_TABLES.filter((x) => x.class === "materialized")) {
    const r = await tx.query(`SELECT * FROM ${t.name}`);
    out[t.name] = r.rows
      .map((row) => JSON.stringify(row, (_, v) => (typeof v === "bigint" ? String(v) : v)))
      .sort();
  }
  return out;
}

/** The log is intact, and replayed into an empty storage gives the same tables (K12). */
async function replaysAsLive(): Promise<void> {
  await store.read((tx) => verifyLog(tx));
  await replica.reset();
  const rows = async (t: string, by: string) =>
    (await store.read((tx) => tx.query(`SELECT * FROM ${t} ORDER BY ${by}`))).rows;
  const events = await rows("log_events", "seq");
  const content = await rows("log_content", "seq, path");
  await replica.store.write(async (tx) => {
    for (const [table, list] of [
      ["log_events", events],
      ["log_content", content],
    ] as const)
      for (const r of list) {
        const cols = Object.keys(r);
        await tx.query(
          `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(r) as never,
        );
      }
    await applyEvents(tx, await readEvents(tx, 1, events.length));
  });
  expect(await replica.store.read(materialized)).toEqual(await store.read(materialized));
}

describe("registerMember", () => {
  it("records a member at v = 3, with no via and no client; replays the same", async () => {
    const before = await tail();
    const r = await register({ connect: true, slots: [gym, health, gym] });
    expect(r).toEqual({
      id: M,
      label: "Alex",
      scopes: ["saveslot.read", "saveslot.connect"],
      slots: [gym, health].sort(),
      state: "active",
      registered_seq: before + 1,
      registered_at: expect.any(String),
    });
    const [ev] = await eventsAfter(before);
    expect(ev?.header).toMatchObject({ type: "principal.registered", v: 3, actor: USER });
    expect(ev?.blocks.get("principal")).toEqual({
      state: "present",
      value: {
        principal: M,
        kind: "member",
        scopes: ["saveslot.read", "saveslot.connect"],
        slots: [gym, health].sort(),
      },
    });
    await replaysAsLive();
  });

  it("again with the same ID: nothing appended, the member as it is now", async () => {
    await register();
    await renameMember(store, ctx(USER), { id: M, label: "Alex B." });
    const before = await tail();
    expect(await register({ label: "Alex", connect: true })).toMatchObject({
      label: "Alex B.",
      scopes: ["saveslot.read"],
    });
    expect(await tail()).toBe(before);
    await revokeMember(store, anchor, ctx(USER), { id: M });
    expect(await refusal(register())).toMatchObject({
      code: "invalid_argument",
      reason: "member_inactive",
    });
  });

  it("checks the label with the names of the connections, and the slots", async () => {
    await issue(USER, "desk");
    const before = await tail();
    const dup = { code: "invalid_argument", reason: "duplicate_name", param: "name" };
    expect(await refusal(register({ label: "desk" }))).toMatchObject(dup);
    expect(await refusal(register({ slots: [] }))).toMatchObject({ reason: "empty_slots" });
    expect(await refusal(register({ slots: [`sl_${"0".repeat(16)}`] }))).toMatchObject({
      code: "not_found",
      reason: "slot",
    });
    expect(await tail()).toBe(before);
    await register();
    expect(await refusal(issue(USER, "Alex"))).toMatchObject(dup);
  });

  it("is the user's only: a member registers no one", async () => {
    await register({ connect: true });
    expect(
      await refusal(registerMember(store, ctx(M), { id: N, label: "Sam", connect: false })),
    ).toMatchObject({ code: "insufficient_scope", required_scope: "user_session" });
  });
});

describe("a member changed", () => {
  it("scopes and range in one event at v = 4; what is the same appends nothing", async () => {
    await register();
    const before = await tail();
    const r = await changeMember(store, anchor, ctx(USER), {
      id: M,
      slots: [health] as never,
      connect: true,
    });
    expect(r).toMatchObject({ scopes: ["saveslot.read", "saveslot.connect"], slots: [health] });
    const evs = await eventsAfter(before);
    expect(evs.map((e) => [e.header["type"], e.header["v"]])).toEqual([
      ["principal.scope_changed", 4],
    ]);
    await changeMember(store, anchor, ctx(USER), { id: M, connect: true });
    await changeMember(store, anchor, ctx(USER), { id: M, slots: [health] as never });
    expect(await tail()).toBe(before + 1);
    // Only one of the two given: the other stays.
    expect(await changeMember(store, anchor, ctx(USER), { id: M, connect: false })).toMatchObject({
      scopes: ["saveslot.read"],
      slots: [health],
    });
    expect(
      await changeMember(store, anchor, ctx(USER), { id: M, slots: "all" }),
    ).not.toHaveProperty("slots");
    await replaysAsLive();
  });

  it("the range's only slot removed: connect alone is refused, for the event would hold no slot", async () => {
    await register({ slots: [gym] });
    await removeSlot(store, ctx(USER), { slot_id: gym } as never);
    expect(
      await refusal(changeMember(store, anchor, ctx(USER), { id: M, connect: true })),
    ).toMatchObject({ code: "invalid_argument", reason: "empty_slots" });
  });

  it("revoked: its label changes, nothing else does; one that does not exist is not found", async () => {
    await register();
    await revokeMember(store, anchor, ctx(USER), { id: M });
    expect(await renameMember(store, ctx(USER), { id: M, label: "Alex C." })).toMatchObject({
      label: "Alex C.",
      state: "revoked",
    });
    expect(
      await refusal(changeMember(store, anchor, ctx(USER), { id: M, connect: true })),
    ).toMatchObject({ reason: "member_inactive" });
    expect(await refusal(renameMember(store, ctx(USER), { id: N, label: "x" }))).toMatchObject({
      code: "not_found",
      reason: "member",
    });
  });
});

describe("a connection a member issues", () => {
  it("needs saveslot.connect, read in the write transaction", async () => {
    await register();
    expect(await refusal(issue(M, "tablet"))).toMatchObject({
      code: "insufficient_scope",
      required_scope: "saveslot.connect",
    });
    await changeMember(store, anchor, ctx(USER), { id: M, connect: true });
    const before = await tail();
    const c = await issue(M, "tablet");
    expect(c.scopes).toEqual(["saveslot.read"]);
    expect(c).not.toHaveProperty("member");
    const [ev] = await eventsAfter(before);
    expect(ev?.header).toMatchObject({ type: "principal.registered", v: 1, actor: M });
    // The user is told who issued it, by the label as it is now.
    await renameMember(store, ctx(USER), { id: M, label: "Alex B." });
    const own = await issue(USER, "desk");
    const list = (await listConnections(store, ctx(USER))).connections;
    expect(list.find((x) => x.id === c.id)?.member).toEqual({ id: M, label: "Alex B." });
    expect(list.find((x) => x.id === own.id)).not.toHaveProperty("member");
    await replaysAsLive();
  });

  it("is within the member's scopes and range: its own range when none is given", async () => {
    await register({ connect: true, slots: [health] });
    expect((await issue(M, "a")).slots).toEqual([health]);
    expect(
      await refusal(issue(M, "b", { scopes: ["saveslot.read", "saveslot.write"] })),
    ).toMatchObject({ code: "insufficient_scope", required_scope: "saveslot.write" });
    // A slot outside its range and one that does not exist are answered the same.
    const at = async (id: string) =>
      JSON.stringify(await refusal(issue(M, "b", { slots: [id] }))).replaceAll(id, "ID");
    expect(await at(gym)).toBe(await at(`sl_${"0".repeat(16)}`));
    expect(await at(gym)).toContain("not_found");
  });

  it("has the member's slots that are there now when none is given, and is refused with none", async () => {
    await register({ connect: true, slots: [health, gym] });
    const freeze = (id: string) =>
      store.write((tx) => tx.query("UPDATE slots SET frozen_by = 'd' WHERE id = $1", [id]));
    await freeze(gym);
    expect((await issue(M, "a")).slots).toEqual([health]);
    await freeze(health);
    expect(await refusal(issue(M, "b"))).toMatchObject({ reason: "empty_slots" });
  });

  it("goes by the member's stored range, not by the context's", async () => {
    await register({ connect: true });
    const narrow = { ...ctx(M), visibility: { kind: "scoped", slots: [{ slot: health }] } };
    const c = await issueConnection(store, narrow as never, { name: "a", via: "token" });
    expect(c).not.toHaveProperty("slots");
  });

  it("is neither issued nor revoked by a member that is revoked", async () => {
    await register({ connect: true });
    const c = await issue(M, "a");
    await store.write((tx) =>
      tx.query("UPDATE principals SET state = 'revoked' WHERE id = $1", [M]),
    );
    const before = await tail();
    const no = { code: "insufficient_scope", required_scope: "user_session" };
    expect(await refusal(issue(M, "b"))).toMatchObject(no);
    expect(await refusal(revokeConnection(store, anchor, ctx(M), { id: c.id }))).toMatchObject(no);
    expect(await tail()).toBe(before);
  });

  it("is revoked by it; another's is answered as one that does not exist, whatever its state", async () => {
    await register({ connect: true });
    await register({ id: N, label: "Sam", connect: true });
    const mine = await issue(M, "mine");
    const active = await issue(N, "a");
    const revoked = await issue(N, "b");
    const disabled = await issue(USER, "c");
    await revokeConnection(store, anchor, ctx(USER), { id: revoked.id });
    await store.write((tx) =>
      tx.query("UPDATE principals SET state = 'disabled' WHERE id = $1", [disabled.id]),
    );
    const at = async (id: string) =>
      JSON.stringify(
        await refusal(revokeConnection(store, anchor, ctx(M), { id: id as never })),
      ).replaceAll(id, "ID");
    const none = await at(NOBODY);
    expect(none).toContain("not_found");
    for (const c of [active, revoked, disabled]) expect(await at(c.id)).toBe(none);
    expect(await stateOf(active.id)).toBe("active");
    const before = await tail();
    // Told as `connections.issue` tells it: without the issuer, which is for the user only.
    for (const _ of ["revoked", "again"]) {
      const r = await revokeConnection(store, anchor, ctx(M), { id: mine.id });
      expect(r).toMatchObject({ id: mine.id, state: "revoked" });
      expect(r).not.toHaveProperty("member");
    }
    expect(await tail()).toBe(before + 1);
    // One that revokes itself is told as little; the user is told.
    const own = await issue(M, "own");
    const itself = await revokeConnection(store, anchor, ctx(own.id), { id: own.id });
    expect(itself).not.toHaveProperty("member");
    expect(await revokeConnection(store, anchor, ctx(USER), { id: own.id })).toMatchObject({
      member: { id: M },
    });
  });

  it("its range is changed by the user, not by the member", async () => {
    await register({ connect: true });
    const c = await issue(M, "tablet");
    const to = { id: c.id, slots: [health] as never };
    expect(await refusal(changeConnectionSlots(store, anchor, ctx(M), to))).toMatchObject({
      required_scope: "user_session",
    });
    expect(await changeConnectionSlots(store, anchor, ctx(USER), to)).toMatchObject({
      slots: [health],
    });
  });
});

describe("a member revoked", () => {
  const setUp = async () => {
    await register({ connect: true });
    const first = await issue(M, "first");
    const second = await issue(M, "second");
    const gone = await issue(M, "gone");
    await revokeConnection(store, anchor, ctx(USER), { id: gone.id });
    const other = await issue(USER, "other");
    return { first, second, other, before: await tail() };
  };

  it.each([
    ["by the user", USER, null, 1],
    ["by itself, leaving", M as string, null, 1],
    ["for its account deleted", "system", "revokeOnAccountDeletion", 3],
  ])("%s: its valid connections in order, then the member", async (_, actor, trigger, v) => {
    const { first, second, other, before } = await setUp();
    const own = scratchAnchorStore();
    const run = () =>
      trigger === null
        ? revokeMember(store, own, ctx(actor), { id: M })
        : revokeOnAccountDeletion(store, own, ctx(actor, trigger), { id: M });
    await run();
    const kept = await own.read(TENANT as never);
    expect(kept.highWater).toBe(await tail());
    const state = new Map(kept.principals.map((e) => [e.principal as string, e.state]));
    expect([first.id, second.id].map((id) => state.get(id))).toEqual(["revoked", "revoked"]);
    expect(state.has(other.id)).toBe(false);
    const evs = await eventsAfter(before);
    expect(
      evs.map((e) => {
        const b = e.blocks.get("principal") as unknown as { value: { principal: string } };
        return [e.header["v"], e.header["actor"], e.header["trigger"], b.value.principal];
      }),
    ).toEqual(
      [first.id, second.id, M].map((id) => [
        v,
        actor,
        trigger === null ? undefined : "account_deleted",
        id,
      ]),
    );
    expect(await stateOf(other.id)).toBe("active");
    await replaysAsLive();
  });

  it("again: nothing appended", async () => {
    await setUp();
    await revokeMember(store, anchor, ctx(USER), { id: M });
    const before = await tail();
    expect(await revokeMember(store, anchor, ctx(M), { id: M })).toMatchObject({
      state: "revoked",
    });
    const system = () => ctx("system", "revokeOnAccountDeletion");
    await revokeOnAccountDeletion(store, anchor, system(), { id: M });
    // One the log does not have.
    await revokeOnAccountDeletion(store, anchor, system(), { id: N });
    expect(await tail()).toBe(before);
  });

  it("by system only for its account deleted", async () => {
    const { before } = await setUp();
    const byAnother = ctx("system", "revokeOnRefreshReplay");
    for (const run of [
      () => revokeOnAccountDeletion(store, anchor, byAnother, { id: M }),
      () => revokeMember(store, anchor, ctx("system", "revokeOnAccountDeletion"), { id: M }),
      () => revokeOnAccountDeletion(store, anchor, ctx(USER), { id: M }),
    ])
      expect(await refusal(run())).toMatchObject({ code: "internal" });
    expect(await tail()).toBe(before);
  });

  it("not by another member", async () => {
    await setUp();
    await register({ id: N, label: "Sam" });
    expect(await refusal(revokeMember(store, anchor, ctx(N), { id: M }))).toMatchObject({
      code: "insufficient_scope",
    });
  });
});

describe("an import disables the members and their connections", () => {
  it("and both are named, now and as of the log, the same", async () => {
    await register({ connect: true });
    const c = await issue(M, "tablet");
    const last = await store.read(readTail);
    await appendImportEvent(store, {
      user: `u_${"7".repeat(26)}` as never,
      tenant: `tn_${"9".repeat(26)}` as never,
      manifest: {
        saveslot_export: 1,
        tenant_id: TENANT,
        event_format: 5,
        restore_count: 0,
        upto: last?.seq ?? 0,
        upto_hash: last?.hash,
        events: last?.seq ?? 0,
        exported_at: nextNow(),
        pending_deletions: "placeholder",
      } as never,
      now: nextNow() as never,
      node: `n_${"5".repeat(26)}` as never,
    });
    expect([await stateOf(M), await stateOf(c.id)]).toEqual(["disabled", "disabled"]);
    const at = await tail();
    const [now, then] = await store.read(async (tx) => [
      await actorsNow(tx, [M, c.id]),
      await actorsAsOf(tx, [M, c.id], at),
    ]);
    expect(now).toEqual(then);
    expect(now?.get(M)).toEqual({ kind: "member", id: M, name: "Alex", state: "disabled" });
    await replaysAsLive();
  });
});

describe("apply stops at a member event the kernel does not write", () => {
  /** Appends and applies one event past the operations' checks, and rolls it back. */
  const applied = async (actor: string, event: object, before?: (id: string) => string) => {
    class Undo extends Error {}
    try {
      await store.write(async (tx) => {
        if (before !== undefined) await tx.query(before(actor));
        const now = nextNow();
        const e = event as { blocks: object };
        const op = await appendOperation(
          tx,
          {
            actor: actor as never,
            now: now as never,
            events: [
              { ...e, blocks: { ctx: { now, ruleset_version: RULESET }, ...e.blocks } } as never,
            ],
          },
          { tail: await readTail(tx), registered: true },
        );
        await applyEvents(tx, eventsOf(op));
        throw new Undo();
      });
    } catch (e) {
      if (e instanceof Undo) return "applied";
      if (e instanceof ApplyError) return e.message;
      throw e;
    }
    return "";
  };
  const connection = (id: string) => ({
    type: "principal.registered",
    blocks: {
      principal: { principal: id, kind: "connection", scopes: ["saveslot.read"], via: "token" },
      name: { name: "new" },
    },
  });
  const revocation = (id: string, extra: object = {}) => ({
    type: "principal.revoked",
    ...extra,
    blocks: { principal: { principal: id } },
  });
  const change = (id: string, slots?: string[]) => ({
    type: "principal.scope_changed",
    blocks: {
      principal: {
        principal: id,
        scopes: ["saveslot.read"],
        ...(slots === undefined ? {} : { slots }),
      },
    },
  });
  const FRESH = `ci_${"6".repeat(26)}`;
  const accountDeleted = { v: 3, trigger: "account_deleted" };
  let mine: string;
  let users: string;

  beforeEach(async () => {
    await register({ connect: true });
    mine = (await issue(M, "mine")).id;
    users = (await issue(USER, "users")).id;
  }, T);

  it("and takes what it does write, by the same way", async () => {
    expect(await applied(M, connection(FRESH))).toBe("applied");
    expect(await applied(M, revocation(mine))).toBe("applied");
    expect(await applied(M, revocation(M))).toBe("applied");
    expect(await applied("system", revocation(mine, accountDeleted))).toBe("applied");
    expect(await applied(USER, change(M, [health]))).toBe("applied");
  });

  it("the actor a member never registered", async () => {
    expect(await applied(N, connection(FRESH))).toMatch(/never registered/);
    expect(await applied(N, revocation(N))).toMatch(/never registered/);
  });

  it("the actor a member revoked or disabled", async () => {
    for (const state of ["revoked", "disabled"]) {
      const set = (id: string) => `UPDATE principals SET state = '${state}' WHERE id = '${id}'`;
      expect(await applied(M, connection(FRESH), set)).toMatch(`is a ${state} member`);
      expect(await applied(M, revocation(M), set)).toMatch(`is a ${state} member`);
    }
  });

  it("a connection issued by a member without saveslot.connect", async () => {
    await changeMember(store, anchor, ctx(USER), { id: M, connect: false });
    expect(await applied(M, connection(FRESH))).toMatch(/may not issue connections/);
  });

  it("an ID registered already", async () => {
    expect(await applied(M, connection(users))).toMatch(/already registered/);
    const again = {
      type: "principal.registered",
      blocks: {
        principal: { principal: M, kind: "member", scopes: ["saveslot.read"] },
        name: { name: "again" },
      },
    };
    expect(await applied(USER, again)).toMatch(/already registered/);
  });

  it("a connection revoked by a member that did not issue it", async () => {
    expect(await applied(M, revocation(users))).toMatch(/did not issue/);
    expect(await applied(M, revocation(NOBODY))).toMatch(/did not issue/);
  });

  it("account_deleted of a connection the user issued", async () => {
    expect(await applied("system", revocation(users, accountDeleted))).toMatch(
      /neither a member nor issued by one/,
    );
  });

  describe("a principal that is not active revoked again", () => {
    const states = ["revoked", "disabled"] as const;
    const put = (id: string, state: string) => () =>
      `UPDATE principals SET state = '${state}' WHERE id = '${id}'`;
    const restored = { v: 2, trigger: "restore" };

    it("a member, whoever revokes it", async () => {
      for (const state of states)
        for (const [actor, extra] of [
          [USER, {}],
          ["system", restored],
          ["system", accountDeleted],
        ] as const)
          expect(await applied(actor, revocation(M, extra), put(M, state))).toMatch(
            `is ${state} already`,
          );
    });

    it("a connection a member issued, by the member or for its account deleted", async () => {
      for (const state of states)
        for (const [actor, extra] of [
          [M, {}],
          ["system", accountDeleted],
        ] as const)
          expect(await applied(actor, revocation(mine, extra), put(mine, state))).toMatch(
            `is ${state} already`,
          );
    });

    it("a connection at v = 1 or 2 is taken: earlier versions took it", async () => {
      for (const id of [mine, users])
        for (const [actor, extra] of [
          [USER, {}],
          [id, {}],
          ["system", { trigger: "oauth_refresh_replay" }],
          ["system", restored],
        ] as const)
          expect(await applied(actor, revocation(id, extra), put(id, "revoked"))).toBe("applied");
    });
  });

  it("a slot not in the log in what a member is registered with, or registers", async () => {
    const at = (e: { blocks: { principal: object } }, slots: string[]) => ({
      ...e,
      blocks: { ...e.blocks, principal: { ...e.blocks.principal, slots } },
    });
    const member = {
      type: "principal.registered",
      v: 3,
      blocks: {
        principal: { principal: N, kind: "member", scopes: ["saveslot.read"] },
        name: { name: "Sam" },
      },
    };
    const none = [`sl_${"0".repeat(16)}`];
    expect(await applied(USER, at(member, none))).toMatch(/not in the log/);
    expect(await applied(M, at(connection(FRESH), none))).toMatch(/not in the log/);
    expect(await applied(USER, at(member, [health]))).toBe("applied");
    expect(await applied(M, at(connection(FRESH), [health]))).toBe("applied");
    // One deleted whole stays named in a range.
    const gone = () => `INSERT INTO deleted_slot_ids (slot_id) VALUES ('${none[0]}')`;
    expect(await applied(USER, at(member, none), gone)).toBe("applied");
    // Of a connection the user issues it is not asked: earlier versions took it.
    expect(await applied(USER, at(connection(FRESH), none))).toBe("applied");
  });

  it("a member never registered renamed, changed or revoked", async () => {
    const rename = {
      type: "principal.renamed",
      blocks: { principal: { principal: N }, name: { name: "x" } },
    };
    for (const e of [rename, change(N), revocation(N)])
      expect(await applied(USER, e)).toMatch(/no connection or member/);
  });

  it("a member revoked already changed; a range naming a slot not in the log", async () => {
    expect(await applied(USER, change(M, [`sl_${"0".repeat(16)}`]))).toMatch(/not in the log/);
    await revokeMember(store, anchor, ctx(USER), { id: M });
    expect(await applied(USER, change(M))).toMatch(/is revoked/);
  });
});

it("an operation by a member never registered is refused, and nothing is written", async () => {
  const before = await tail();
  await expect(
    store.write((tx) =>
      appendOperation(tx, {
        actor: N,
        now: nextNow() as never,
        events: [
          {
            type: "principal.revoked",
            blocks: {
              ctx: { now: nextNow(), ruleset_version: RULESET },
              principal: { principal: N },
            },
          } as never,
        ],
      }),
    ),
  ).rejects.toThrow(/registers the member first/);
  expect(await tail()).toBe(before);
});
