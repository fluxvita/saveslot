// A connection instance's slot range changed after it was issued (04-contract §12, §15, §17;
// 04-contract-types §8.1; 09-event-format §5.3 `principal.scope_changed`): the order of refusals,
// the event and what `apply` makes of it, "the same range" without removed slots, a page bound to
// the range it began with, a write sent again after its slot left the range, the stop conditions
// of `apply`, and the log replayed and imported with it. Fictional IDs and names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendOperation,
  applyEvents,
  type ConnectionRecord,
  catalogInTx,
  changeConnectionSlots,
  confirmDeletion,
  createOpsContext,
  createTenant,
  effectOf,
  eventsOf,
  importIntoStaging,
  issueConnection,
  KERNEL_TABLES,
  listConnections,
  OpsError,
  previewDeletion,
  query,
  ReadError,
  type ReadTx,
  readEvents,
  readTail,
  removeSlot,
  renameConnection,
  resolve,
  revokeConnection,
  SchemaDraftError,
  schemaDraft,
  type TenantStore,
  verifyLog,
  WriteError,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bodyOf, exportFileOf } from "./testing/export-file.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

let minute = 0;
type Visibility = { kind: "all" } | { kind: "scoped"; slots: { slot: string }[] };
const ctx = (actor: string, visibility: Visibility = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility,
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60)}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  } as never);

/** The context a request of `c` gets, its range read as the service reads it (auth.ts). */
const as = (c: ConnectionRecord) =>
  ctx(
    c.id,
    c.slots === undefined
      ? { kind: "all" }
      : { kind: "scoped", slots: c.slots.map((slot) => ({ slot })) },
  );

const roots: string[] = [];
const stores: TenantStore[] = [];
async function open(name: string): Promise<TenantStore> {
  const root = mkdtempSync(join(tmpdir(), `saveslot-slot-range-${name}-`));
  roots.push(root);
  const s = await testBackend().open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  stores.push(s);
  return s;
}

const refusal = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (
      e instanceof OpsError ||
      e instanceof ReadError ||
      e instanceof WriteError ||
      e instanceof SchemaDraftError
    )
      return { code: e.code, ...e.detail };
    throw e;
  }
  return "accepted";
};

/** A slot with one timeless table `runs` (or `table`), created by the user; its ID. */
async function slot(name: string, table = "runs"): Promise<string> {
  const r = (await schemaDraft(store, ctx(USER), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: table,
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

const tail = (s: TenantStore) => s.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const connection = async (id: string) =>
  (await listConnections(store, ctx(USER), { include_revoked: true })).connections.find(
    (c) => c.id === id,
  ) as ConnectionRecord;
const change = (id: string, slots: readonly string[] | "all") =>
  changeConnectionSlots(store, scratchAnchorStore(), ctx(USER), {
    id: id as never,
    slots: slots as never,
  });
/** A new slot `name` with one table `notes`, drafted as `c`. */
const draftAs = (c: ConnectionRecord, name: string) =>
  schemaDraft(store, as(c), {
    document: {
      slot: name,
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "notes",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never);

let store: TenantStore;
let health: string;
let gym: string;
let ledger: string;
let x: ConnectionRecord;

beforeAll(async () => {
  store = await open("main");
  await createTenant(store, ctx(USER));
  health = await slot("health");
  gym = await slot("gym");
  ledger = await slot("ledger", "expenses");
  x = await issueConnection(store, ctx(USER), {
    name: "watch · connector",
    slots: [health as never],
    via: "token",
  });
}, T);

afterAll(async () => {
  await Promise.allSettled(stores.map((s) => s.close()));
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

describe("connections.update with slots: what is refused, in order, and appends nothing", () => {
  it.each([
    [
      "a connection that does not exist, before an empty list",
      () => change(`ci_${"5".repeat(26)}`, []),
      { code: "not_found", reason: "connection", param: "id" },
    ],
    [
      "an empty list, before a slot that does not exist",
      () => change(x.id, []),
      { code: "invalid_argument", reason: "empty_slots", param: "slots" },
    ],
    [
      "a slot that does not exist",
      () => change(x.id, [health, `sl_${"0".repeat(16)}`]),
      { code: "not_found", reason: "slot", param: "slots" },
    ],
    [
      "a connection changing its own range",
      () => changeConnectionSlots(store, scratchAnchorStore(), as(x), { id: x.id, slots: "all" }),
      { code: "insufficient_scope", required_scope: "user_session" },
    ],
  ])("%s", async (_, run, expected) => {
    const before = await tail(store);
    expect(await refusal(run())).toEqual(expected);
    expect(await tail(store)).toBe(before);
  });
});

describe("the range changes, and principal.scope_changed records the whole new state", () => {
  it("widened to a list: the slot IDs ascending and once; the scopes as they were", async () => {
    const before = await tail(store);
    const r = await change(x.id, [ledger, health, ledger]);
    expect(r.slots).toEqual([health, ledger].sort());
    expect(r.scopes).toEqual(x.scopes);
    const [ev] = await store.read((tx) => readEvents(tx, before + 1, before + 1));
    expect(ev?.header).toMatchObject({ type: "principal.scope_changed", v: 2, actor: USER });
    expect(ev?.blocks.get("principal")).toEqual({
      state: "present",
      value: { principal: x.id, scopes: x.scopes, slots: [health, ledger].sort() },
    });
    expect([...(ev?.blocks.keys() ?? [])].sort()).toEqual(["ctx", "principal"]);
    expect((await connection(x.id)).slots).toEqual([health, ledger].sort());
  });

  it("the same range again, in another order: nothing appended", async () => {
    const before = await tail(store);
    expect((await change(x.id, [ledger, health])).slots).toEqual([health, ledger].sort());
    expect(await tail(store)).toBe(before);
  });

  it('to "all": no slots in the event; "all" again appends nothing', async () => {
    const before = await tail(store);
    const r = await change(x.id, "all");
    expect(r).not.toHaveProperty("slots");
    const [ev] = await store.read((tx) => readEvents(tx, before + 1, before + 1));
    expect(ev?.blocks.get("principal")).toEqual({
      state: "present",
      value: { principal: x.id, scopes: x.scopes },
    });
    await change(x.id, "all");
    expect(await tail(store)).toBe(before + 1);
  });

  it("a slot removed from the range does not count: the range without it is the same", async () => {
    const spare = await slot("spare");
    await change(x.id, [health, spare]);
    await removeSlot(store, ctx(USER), { slot_id: spare } as never);
    const before = await tail(store);
    expect((await change(x.id, [health])).slots).toEqual([health, spare].sort());
    expect(await tail(store)).toBe(before);
    // The removed slot itself is no slot to give.
    expect(await refusal(change(x.id, [health, spare]))).toEqual({
      code: "not_found",
      reason: "slot",
      param: "slots",
    });
    await change(x.id, [health, gym]);
    expect((await connection(x.id)).slots).toEqual([health, gym].sort());
  });

  it("a revoked connection is refused (connection_inactive); its name still changes", async () => {
    const y = await issueConnection(store, ctx(USER), { name: "old tablet", via: "token" });
    await revokeConnection(store, scratchAnchorStore(), ctx(USER), { id: y.id });
    const before = await tail(store);
    expect(await refusal(change(y.id, [health]))).toEqual({
      code: "invalid_argument",
      reason: "connection_inactive",
      param: "id",
    });
    expect(await tail(store)).toBe(before);
    expect(
      await renameConnection(store, ctx(USER), { id: y.id, name: "older tablet" }),
    ).toMatchObject({ name: "older tablet", state: "revoked" });
  });
});

describe("a caller that may only narrow (13-web-viewer/02-sessions §3.2)", () => {
  class Wider extends Error {}
  const narrow = (id: string, slots: readonly string[] | "all") =>
    changeConnectionSlots(
      store,
      scratchAnchorStore(),
      ctx(USER),
      { id: id as never, slots: slots as never },
      { widerRefused: () => new Wider() },
    );
  const fresh = (name: string, slots?: readonly string[]) =>
    issueConnection(store, ctx(USER), {
      name,
      via: "token",
      ...(slots === undefined ? {} : { slots: slots as never }),
    });

  it("a range within the present one is taken; one that is not is refused and appends nothing", async () => {
    const c = await fresh("narrowed · agent");
    // From all to a list is narrower, one of every slot too; from that list to all is wider.
    const every = [health, gym, ledger];
    expect((await narrow(c.id, every)).slots).toEqual([...every].sort());
    await expect(narrow(c.id, "all")).rejects.toBeInstanceOf(Wider);
    expect((await narrow(c.id, [health, gym])).slots).toEqual([health, gym].sort());
    const before = await tail(store);
    for (const slots of [[ledger], [health, ledger], every, "all"] as const)
      await expect(narrow(c.id, slots)).rejects.toBeInstanceOf(Wider);
    // What is refused to anyone is refused as to anyone, and the same range is no change.
    expect(await refusal(narrow(c.id, []))).toMatchObject({ reason: "empty_slots" });
    expect((await narrow(c.id, [gym, health])).slots).toEqual([health, gym].sort());
    expect(await tail(store)).toBe(before);
  });

  it("judged on the range at the write, not at the call: another change that comes first counts", async () => {
    const c = await fresh("raced · agent", [health, gym]);
    const [first, second] = await Promise.allSettled([change(c.id, [health]), narrow(c.id, [gym])]);
    expect(first.status).toBe("fulfilled");
    expect(second).toMatchObject({ status: "rejected", reason: expect.any(Wider) });
    expect((await connection(c.id)).slots).toEqual([health]);
  });
});

describe("a limited range and slot creation", () => {
  it('a list cannot create a slot; moved to "all", it can; moved back, it cannot', async () => {
    const draft = draftAs;
    let c = await change(x.id, [health]);
    expect(await refusal(draft(c, "journal"))).toEqual({
      code: "insufficient_scope",
      required_scope: "all_slots",
    });
    c = await change(x.id, "all");
    expect(await draft(c, "journal")).toMatchObject({ slot_id: expect.stringMatching(/^sl_/) });
    c = await change(x.id, [health]);
    expect(await refusal(draft(c, "diary"))).toEqual({
      code: "insufficient_scope",
      required_scope: "all_slots",
    });
  });
});

describe("a later page is bound to the range of its first page (04-contract §15)", () => {
  it("the range changed since: handle_expired (scope_changed), widened or narrowed", async () => {
    for (const note of ["a", "b", "c"]) {
      await write(store, ctx(USER), {
        sv: 1,
        ops: [{ intent: "insert", table: "health.runs", set: { note } }],
      });
    }
    const page = (c: ConnectionRecord, position?: string) =>
      query(store, as(c), {
        table: "health.runs",
        limit: 1,
        ...(position !== undefined ? { position } : {}),
      }) as unknown as Promise<{ next_position: string }>;
    // Widened since the first page.
    let c = await change(x.id, [health]);
    let first = await page(c);
    expect(first.next_position).toEqual(expect.any(String));
    expect(await refusal(page(c, first.next_position))).toBe("accepted");
    c = await change(x.id, [health, gym]);
    expect(await refusal(page(c, first.next_position))).toEqual({
      code: "handle_expired",
      reason: "scope_changed",
      param: "position",
    });
    // Narrowed since the first page.
    first = await page(c);
    c = await change(x.id, [health]);
    expect(await refusal(page(c, first.next_position))).toEqual({
      code: "handle_expired",
      reason: "scope_changed",
      param: "position",
    });
  });

  it("a range of all slots: slots created or removed since do not expire the page", async () => {
    const first = (await query(store, ctx(USER), {
      table: "health.runs",
      limit: 1,
    })) as unknown as {
      next_position: string;
    };
    const temp = await slot("temp");
    await removeSlot(store, ctx(USER), { slot_id: temp } as never);
    expect(
      await refusal(
        query(store, ctx(USER), { table: "health.runs", limit: 1, position: first.next_position }),
      ),
    ).toBe("accepted");
  });

  it("a position from before positions bound the range is expired as an older format (format_changed)", async () => {
    const first = (await query(store, ctx(USER), {
      table: "health.runs",
      limit: 1,
    })) as unknown as {
      next_position: string;
    };
    const o = JSON.parse(Buffer.from(first.next_position, "base64url").toString("utf8"));
    delete o.w;
    const old = Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
    expect(
      await refusal(query(store, ctx(USER), { table: "health.runs", limit: 1, position: old })),
    ).toEqual({ code: "handle_expired", reason: "format_changed", param: "position" });
  });
});

describe("a write sent again after its slot left the range (04-contract §5.4)", () => {
  it("is not replayed, and not written again in a slot of the new range with that table name", async () => {
    let c = await change(x.id, [health]);
    const request = {
      sv: 1,
      idempotency_key: "sync-0042",
      ops: [{ intent: "insert", table: "runs", set: { note: "morning run" } }],
    };
    expect(effectOf(await write(store, as(c), request))).toMatchObject({ effect: "appended" });
    expect(effectOf(await write(store, as(c), request))).toMatchObject({ effect: "replayed" });
    // `runs` in the new range is gym's.
    c = await change(x.id, [gym]);
    const before = await tail(store);
    expect(await refusal(write(store, as(c), request))).toMatchObject({
      code: "unknown_table",
      name: "runs",
      param: "ops/0/table",
    });
    expect(await tail(store)).toBe(before);
    expect(
      ((await query(store, ctx(USER), { table: "gym.runs" })) as unknown as { total: number })
        .total,
    ).toBe(0);
    await change(x.id, [health]);
  });
});

describe("a result replayed after its slot left the range (04-contract `resolve`, `delete`)", () => {
  // biome-ignore lint/suspicious/noExplicitAny: results read as JSON
  type Any = any;

  it("resolve sent again under the same request key: not_found, the decision not replayed", async () => {
    const y = await issueConnection(store, ctx(USER), {
      name: "phone · resolver",
      slots: [health as never, gym as never],
      via: "token",
    });
    const wr = (ops: unknown[]): Promise<Any> => write(store, as(y), { sv: 1, ops } as never);
    const first = await wr([{ table: "gym.runs", intent: "insert", set: { note: "draft" } }]);
    const row = first.ops[0].target.row as string;
    const ver = first.ops[0].ver as string;
    await wr([{ table: "gym.runs", intent: "update", row, ver, set: { note: "kept" } }]);
    // A second write from the same ver: a candidate, and its item.
    const second = await wr([
      { table: "gym.runs", intent: "update", row, ver, set: { note: "other" } },
    ]);
    const item = second.pending?.[0];
    expect(item?.id).toBeDefined();
    const decide = {
      id: item.id,
      decision: "keep_effective",
      item_ver: item.item_ver,
      idempotency_key: "resolve-0001",
    };
    expect(effectOf(await resolve(store, as(y), decide as never))).toMatchObject({
      effect: "appended",
    });
    expect(effectOf(await resolve(store, as(y), decide as never))).toMatchObject({
      effect: "replayed",
    });
    const narrowed = await change(y.id, [health]);
    const before = await tail(store);
    expect(await refusal(resolve(store, as(narrowed), decide as never))).toEqual({
      code: "not_found",
      reason: "item",
      param: "id",
    });
    expect(await tail(store)).toBe(before);
  });

  it("a dc_ confirmed already: answered as one never given, not replayed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "saveslot-slot-range-anchor-"));
    roots.push(dir);
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    const z = await issueConnection(store, ctx(USER), {
      name: "laptop · cleaner",
      slots: [health as never, gym as never],
      via: "token",
    });
    await write(store, ctx(USER), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "GYM-WORDS a run to forget" }],
      ops: [{ table: "gym.runs", intent: "insert", set: { note: "to forget" } }],
    } as never);
    const source = await store.read(async (tx) => {
      const r = await tx.query<{ source_id: string }>(
        `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
         WHERE c.path = 'text' AND c.body LIKE '%GYM-WORDS%'`,
      );
      return r.rows[0]?.source_id as string;
    });
    const { binding } = await previewDeletion(store, { sources: [source] });
    const confirm = { binding, handle: "dc_range_0001" };
    await confirmDeletion(store, anchor, as(z), confirm);
    expect(((await confirmDeletion(store, anchor, as(z), confirm)) as Any).replayed).toBe(true);
    const narrowed = await change(z.id, [health]);
    const before = await tail(store);
    expect(await refusal(confirmDeletion(store, anchor, as(narrowed), confirm))).toEqual({
      code: "invalid_argument",
      reason: "malformed",
      param: "confirm",
    });
    expect(await tail(store)).toBe(before);
  });
});

describe("apply stops on a principal.scope_changed the kernel never writes (09 §5.3)", () => {
  const appendChange = (principal: Record<string, unknown>, actor = USER, trigger?: string) =>
    store.write(async (tx) => {
      const op = await appendOperation(tx, {
        actor: actor as never,
        now: "2026-11-10T09:00:00.000Z" as never,
        events: [
          {
            type: "principal.scope_changed",
            ...(trigger === undefined ? {} : { trigger }),
            blocks: {
              ctx: { now: "2026-11-10T09:00:00.000Z", ruleset_version: 1 },
              principal,
            },
          } as never,
        ],
      });
      await applyEvents(tx, eventsOf(op));
    });

  it.each([
    ["other scopes", () => ({ principal: x.id, scopes: ["saveslot.read"], slots: [health] })],
    [
      "a slot not in the log",
      () => ({ principal: x.id, scopes: x.scopes, slots: [`sl_${"3".repeat(16)}`] }),
    ],
    [
      "a connection never registered",
      () => ({ principal: `ci_${"4".repeat(26)}`, scopes: x.scopes }),
    ],
  ])("%s", async (_, principal) => {
    const before = await tail(store);
    await expect(appendChange(principal())).rejects.toThrow();
    expect(await tail(store)).toBe(before);
  });

  it("a revoked connection", async () => {
    const z = await issueConnection(store, ctx(USER), { name: "gone", via: "token" });
    await revokeConnection(store, scratchAnchorStore(), ctx(USER), { id: z.id });
    await expect(appendChange({ principal: z.id, scopes: z.scopes })).rejects.toThrow(/revoked/);
  });

  it.each([
    ["an empty range by a user", USER, undefined],
    ["system without a trigger", "system", undefined],
    ["system with another trigger", "system", "migration"],
  ])("%s", async (_, actor, trigger) => {
    const before = await tail(store);
    await expect(
      appendChange({ principal: x.id, scopes: x.scopes, slots: [] }, actor, trigger),
    ).rejects.toThrow();
    expect(await tail(store)).toBe(before);
  });

  it("system with trigger restore: an empty range is applied, and the connection sees no slot, replayed too", async () => {
    const z = await issueConnection(store, ctx(USER), {
      name: "restored",
      slots: [gym as never],
      via: "token",
    });
    const before = await tail(store);
    await appendChange({ principal: z.id, scopes: z.scopes, slots: [] }, "system", "restore");
    expect(await tail(store)).toBe(before + 1);
    const sql = "SELECT slots FROM principals WHERE id = $1";
    const row = await store.read(
      async (tx) => (await tx.query<{ slots: string | null }>(sql, [z.id])).rows[0],
    );
    expect(JSON.parse(row?.slots ?? "null")).toEqual([]);
    // An empty range is no slot, not every slot: nothing listed, nothing written, no slot created.
    const c = await connection(z.id);
    expect(c.slots).toEqual([]);
    const listed = await store.read((tx) =>
      catalogInTx(tx, {
        actor: z.id as never,
        task: null,
        now: "2026-11-10T09:00:00.000Z" as never,
        visibility: { kind: "scoped", slots: [] } as never,
        params: { level: "list" },
        read: "rd_0000000000000000" as never,
      }),
    );
    expect(listed.result).toEqual({ level: "list", total: 0, slots: [] });
    const at = await tail(store);
    expect(
      await refusal(
        write(store, as(c), {
          sv: 1,
          ops: [{ intent: "insert", table: "gym.runs", set: { note: "unseen" } }],
        }),
      ),
    ).toMatchObject({ code: "unknown_table", param: "ops/0/table" });
    expect(await refusal(draftAs(c, "unseen"))).toEqual({
      code: "insufficient_scope",
      required_scope: "all_slots",
    });
    expect(await tail(store)).toBe(at);
    // Replayed from the start into an empty storage, the range is still empty.
    const replica = await replayed(store, "replica-empty-range");
    expect(
      await replica.read(
        async (tx) => (await tx.query<{ slots: string | null }>(sql, [z.id])).rows[0]?.slots,
      ),
    ).toBe("[]");
    // The same writing with a slot in it is taken as well.
    await appendChange({ principal: z.id, scopes: z.scopes, slots: [gym] }, "system", "restore");
    expect((await connection(z.id)).slots).toEqual([gym]);
  });
});

/** A new storage holding `from`'s log, every event of it applied from the start. */
async function replayed(from: TenantStore, name: string): Promise<TenantStore> {
  const replica = await open(name);
  const events = await from.read((tx) => tx.query("SELECT * FROM log_events ORDER BY seq"));
  const content = await from.read((tx) => tx.query("SELECT * FROM log_content ORDER BY seq, path"));
  await replica.write(async (tx) => {
    for (const rows of [
      ["log_events", events.rows],
      ["log_content", content.rows],
    ] as const) {
      for (const r of rows[1]) {
        const cols = Object.keys(r);
        await tx.query(
          `INSERT INTO ${rows[0]} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(r) as never,
        );
      }
    }
    await applyEvents(tx, await readEvents(tx, 1, (await readTail(tx))?.seq ?? 0));
  });
  return replica;
}

/** Every row of every materialized table, in a fixed order. */
async function materialized(tx: ReadTx): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of KERNEL_TABLES.filter((t) => t.class === "materialized")) {
    const r = await tx.query(`SELECT * FROM ${t.name}`);
    out[t.name] = r.rows
      .map((row) => JSON.stringify(row, (_, v) => (typeof v === "bigint" ? String(v) : v)))
      .sort();
  }
  return out;
}

describe("replayed, verified and imported with the event", () => {
  it(
    "the log is intact; replayed from the start into an empty storage, the same principals",
    async () => {
      expect(await store.read((tx) => verifyLog(tx))).toMatchObject({ chain: { intact: true } });
      const replica = await replayed(store, "replica");
      const live = await store.read(materialized);
      const again = await replica.read(materialized);
      expect(again["principals"]).toEqual(live["principals"]);
    },
    T,
  );

  it(
    "an export of it imports: the staging storage has the same principals",
    async () => {
      const file = await exportFileOf(store, TENANT);
      expect(file.some((l) => l.includes('"principal.scope_changed"'))).toBe(true);
      const staging = await open("staging");
      await importIntoStaging({ staging, body: bodyOf(file, 999) });
      const rows = (s: TenantStore) =>
        s.read(async (tx) => (await tx.query("SELECT * FROM principals ORDER BY id")).rows);
      expect(await rows(staging)).toEqual(await rows(store));
    },
    T,
  );

  it(
    "the kernel's export says event format 2 for it (09 §8, §1.7), 1 for a later segment without new shapes, and imports",
    async () => {
      const exported = async (afterSeq?: number) => {
        const lines: string[] = [];
        await store.read((tx) =>
          writeExport(
            tx,
            {
              exportedAt: "2026-11-10T08:00:00.000Z",
              ...(afterSeq === undefined ? {} : { afterSeq }),
            },
            async (l) => {
              lines.push(l.replace(/\n$/, ""));
            },
          ),
        );
        return lines;
      };
      const file = await exportFileOf(store, TENANT);
      const whole = await exported();
      expect(JSON.parse(whole[0] as string)).toMatchObject({ event_format: 2 });
      expect(whole.length).toBe(file.length);
      // After the last principal.scope_changed: none of its events is of version 2 (or none at all).
      const last = Number(
        (
          await store.read((tx) =>
            tx.query<{ s: unknown }>(
              "SELECT max(seq) AS s FROM log_events WHERE type = 'principal.scope_changed'",
            ),
          )
        ).rows[0]?.s,
      );
      const later = await exported(last);
      const kinds = later.slice(1).map((l) => JSON.parse(l).h as { type: string; v: number });
      expect(kinds.every((h) => h.v === 1)).toBe(true);
      expect(JSON.parse(later[0] as string)).toMatchObject({ event_format: 1, after: last });
      const staging = await open("staging-own-export");
      await importIntoStaging({ staging, body: bodyOf(whole, 999) });
      const rows = (s: TenantStore) =>
        s.read(async (tx) => (await tx.query("SELECT * FROM principals ORDER BY id")).rows);
      expect(await rows(staging)).toEqual(await rows(store));
    },
    T,
  );
});
