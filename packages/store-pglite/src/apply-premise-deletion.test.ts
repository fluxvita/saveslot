// apply of what a deletion does to premise declarations (09-event-format §5.7, §5.9 "The `v` of a
// deletion", §5.10), on events made by hand: this version reads them and writes none. A deletion
// listing a declaration's business time, its marks repointed; its cancellation, a mark since an
// earlier operation; its tombstone. What the log's metadata does not bear out stops apply. Each log
// that applies is replayed into an empty storage as well. Fictional text.

import {
  ApplyError,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  deletionRow,
  eventsOf,
  planCancellation,
  planDeletionOf,
  planWithDerived,
  readBufferOf,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { COMPILED_V1, createSlotEvents, SLOT, writeInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 60_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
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
  ],
};
const CHANGES = [
  { target: { slot: true }, change: "create_slot" },
  { target: { table: "t1" }, change: "add_table" },
  { target: { table: "t2" }, change: "add_table" },
].map((c) => ({
  ...c,
  class: "create",
  compatible_with_old_writes: true,
  destructive: false,
  auto: true,
}));

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
let ids = 0;
const now = () => {
  minute++;
  return `2026-11-05T0${Math.floor(minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
};
const newId = (kind: "row" | "entity" | "source" | "item" | "partition") => {
  ids++;
  const n = String(ids).padStart(kind === "row" || kind === "entity" ? 26 : 16, "0");
  return `${{ row: "r_", entity: "e_", source: "s_", item: "pi_", partition: "p_" }[kind]}${n}`;
};
const opts = (task: string | null) => ({
  actor: USER as never,
  task,
  now: now(),
  windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
  visibility: { kind: "all" } as never,
  newId,
  reads: readBufferOf(s.store),
});
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type R = any;
const send = async (params: unknown, task: string | null = null): Promise<R> =>
  s.store.write((tx) => writeInTx(tx, { ...opts(task), params } as never));
beforeAll(async () => {
  s = await openReusable("saveslot-apply-premise-deletion-");
  scratch = await openReusable("saveslot-apply-premise-deletion-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  readBufferOf(s.store).take();
  ids = 0;
  await createTenant(
    s.store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: "2026-11-05T00:00:00.000Z",
      confirmation: null,
    }),
  );
  await s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: "2026-11-05T00:00:30.000Z" as never,
      events: createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }),
    });
    await applyEvents(tx, eventsOf(op));
  });
}, T);

const D1 = `pi_${"7".repeat(16)}`;
const D2 = `pi_${"8".repeat(16)}`;
const tail = () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const next = async () => (await tail()) + 1;

/** Appends and applies one operation made by hand; its number. */
const append = (events: { type: string; v?: number; blocks: object }[], system = false) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: system ? "system" : USER,
      now: now(),
      events: events.map((e) => ({
        ...e,
        slot: SLOT,
        ...(system ? { trigger: "deletion_expiry" } : {}),
      })),
    } as never);
    await applyEvents(tx, eventsOf(op));
    return Number(op.events[0]?.seq);
  });

/** The error `f` stops with, nothing written. */
const stops = async (f: () => Promise<unknown>): Promise<string> => {
  const before = await tail();
  const e = await f().then(
    () => undefined,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ApplyError);
  expect((e as ApplyError).reason).toBe("inconsistent");
  expect(await tail()).toBe(before);
  return (e as ApplyError).message;
};

const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

const decl = async () => {
  const r = await s.store.read((tx) =>
    tx.query("SELECT state, reason, since::int, valid FROM premise_decls"),
  );
  expect(r.rows).toHaveLength(1);
  return r.rows[0] as { state: string; reason: string | null; since: number | null; valid: string };
};

interface World {
  /** The entity the premise names, and its version when declared. */
  readonly y: string;
  readonly yVer: number;
  /** Its latest version, for the next change. */
  readonly ver: { now: string };
  /** The operation declaring, its evidence, and the addresses a deletion of that lists. */
  readonly w: number;
  readonly evidence: number;
  readonly ref: { op: number; i: 0; j: 0 };
}

/** A row restated for November on `y`, with one piece of evidence. */
async function declared(): Promise<World> {
  const y = await send({
    sv: 1,
    ops: [{ intent: "insert", table: "entities", set: { b: "y" }, valid_from: "2026-10-01" }],
  });
  const a = await send({ sv: 1, ops: [{ intent: "insert", table: "rows", set: { b: "9" } }] });
  const w = await send({
    sv: 1,
    evidence: [{ kind: "user_message", text: "still holds for November" }],
    ops: [
      {
        intent: "update",
        table: "rows",
        row: a.ops[0].target.row,
        ver: a.ops[0].ver,
        premises: [
          {
            table: "entities",
            entity: y.ops[0].target.entity,
            ver: y.ops[0].ver,
            valid_during: ["2026-11-01", "2026-12-01"],
          },
        ],
      },
    ],
  });
  const evidence = await s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'source.recorded'",
      [w.seq],
    );
    return Number(r.rows[0]?.seq);
  });
  return {
    y: y.ops[0].target.entity,
    yVer: y.seq,
    ver: { now: y.ops[0].ver },
    w: w.seq,
    evidence,
    ref: { op: w.seq, i: 0, j: 0 },
  };
}

/** `y` changed from `from` on: marks the premise if its range is reached. */
const change = async (x: World, from: string, value: string, to?: string): Promise<number> => {
  const r = await send({
    sv: 1,
    ops: [
      {
        intent: "update",
        table: "entities",
        entity: x.y,
        ver: x.ver.now,
        set: { b: value },
        valid_from: from,
        ...(to !== undefined ? { valid_to: to } : {}),
      },
    ],
  });
  expect(r.pending ?? []).toEqual([]);
  x.ver.now = r.ops[0].ver;
  return r.seq;
};

const ctxBlock = () => ({
  now: now(),
  today: "2026-11-05",
  ruleset_version: 1,
  policy_version: 1,
});
const targets = (x: World, by: number, lists: object) => ({
  "targets/0": { table: "t2", entity: x.y, by_event: by, ...lists },
});
/** The deletion of the premise's evidence, with a `premise.changed` of `lists` when given. */
const confirmation = async (x: World, lists?: object, v = 3, id = D1) => {
  const self = await next();
  return append([
    {
      type: "deletion.confirmed",
      v,
      blocks: {
        ctx: ctxBlock(),
        target: {
          deletion: id,
          kind: "privacy",
          due_at: "2026-11-30T00:00:00.000Z",
          sources: [x.evidence],
          origin: "request",
        },
        positions: [
          { seq: x.w, path: "ops/0/premise_valid/0" },
          { seq: x.evidence, path: "text" },
          { seq: self, path: "summary" },
        ],
        summary: { hash: "c".repeat(64) },
      },
    },
    ...(lists === undefined ? [] : [{ type: "premise.changed", blocks: targets(x, self, lists) }]),
  ]);
};
const cancellation = async (x: World, lists?: object, v = 2, id = D1) => {
  const self = await next();
  return append([
    {
      type: "deletion.cancelled",
      v,
      blocks: { ctx: ctxBlock(), target: { deletion: id, origin: "request" } },
    },
    ...(lists === undefined ? [] : [{ type: "premise.changed", blocks: targets(x, self, lists) }]),
  ]);
};
/** An operation of a write's head alone, with a `premise.changed` of `lists`. */
const elsewhere = async (x: World, lists: object) => {
  const self = await next();
  return append([
    {
      type: "write.head",
      blocks: {
        ctx: { ...ctxBlock(), literal_checker: "literal@1" },
        request: { sv: 1, sv_basis: "explicit", op_count: 1 },
        "ops/0/target": { table: "t2", entity: x.y, intent: "update" },
      },
    },
    { type: "premise.changed", blocks: targets(x, self, lists) },
  ]);
};

describe("a deletion listing a premise declaration's business time", () => {
  it(
    "confirmed at v = 3, its mark repointed; cancelled at v = 2, the mark as it was",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z");
      expect(await decl()).toMatchObject({ state: "changed", reason: "plan_changed", since: u });
      const d = await confirmation(x, { repointed: [x.ref] });
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
      await cancellation(x, { repointed: [{ ...x.ref, since: u, reason: "plan_changed" }] });
      const back = await decl();
      expect(back).toMatchObject({ state: "changed", reason: "plan_changed", since: u });
      expect(back.valid).not.toBeNull();
      await replaysTheSame();
    },
    T,
  );

  it(
    "a mark the deletion took away put back since the write that made it; one it made matched",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z");
      await confirmation(x, { matched: [x.ref] });
      expect(await decl()).toMatchObject({ state: "current", reason: null, since: null });
      await cancellation(x, { changed: [{ ...x.ref, reason: "plan_changed", since: u }] });
      expect(await decl()).toMatchObject({ state: "changed", reason: "plan_changed", since: u });
      await replaysTheSame();
    },
    T,
  );

  it(
    "carried out: the declaration's copy of the business time goes with the block, a replay the same",
    async () => {
      const x = await declared();
      const d = await confirmation(x, { changed: [{ ...x.ref, reason: "deleted" }] });
      expect((await decl()).valid).not.toBeNull();
      await append(
        [
          {
            type: "deletion.executed",
            blocks: {
              target: { deletion: D1, reason: "expiry" },
              positions: [
                { seq: x.w, path: "ops/0/premise_valid/0" },
                { seq: x.evidence, path: "text" },
                { seq: d, path: "summary" },
              ],
            },
          },
        ],
        true,
      );
      expect(await decl()).toEqual({ state: "changed", reason: "deleted", since: d, valid: null });
      await replaysTheSame();
    },
    T,
  );

  it(
    "its range is the whole time line from the confirmation on, and what it was once cancelled",
    async () => {
      const x = await declared();
      // October is before the range declared, and before the day of declaring.
      await change(x, "2026-10-10", "a", "2026-10-11");
      expect((await decl()).state).toBe("current");
      await confirmation(x);
      const u = await change(x, "2026-10-12", "b", "2026-10-13");
      expect(await decl()).toMatchObject({ state: "changed", reason: "retroactive", since: u });
      await cancellation(x, { matched: [x.ref] });
      await change(x, "2026-10-14", "c", "2026-10-15");
      expect((await decl()).state).toBe("current");
      await replaysTheSame();
    },
    T,
  );

  it(
    "at the version of a deletion listing none, stops",
    async () => {
      const x = await declared();
      expect(await stops(() => confirmation(x, undefined, 1))).toContain("at v = 1, not 3");
      await confirmation(x);
      expect(await stops(() => cancellation(x, undefined, 1))).toContain("at v = 1, not 2");
    },
    T,
  );
});

describe("no such deletion is written by this version", () => {
  it(
    "its preview is refused, and so is the cancellation of one confirmed by another version",
    async () => {
      const x = await declared();
      const refused = { code: "internal", detail: { reason: "not_implemented", kind: "premise" } };
      await expect(
        s.store.write(async (tx) =>
          planWithDerived(
            tx,
            await planDeletionOf(tx, { slot: SLOT, sources: [x.evidence as never] }),
          ),
        ),
      ).rejects.toMatchObject({
        ...refused,
        detail: { ...refused.detail, row: expect.any(String), ops: [x.ref.op] },
      });
      await confirmation(x);
      await expect(
        s.store.read(async (tx) => planCancellation(tx, (await deletionRow(tx, D1)) as never)),
      ).rejects.toMatchObject({
        ...refused,
        detail: { ...refused.detail, row: expect.any(String) },
      });
    },
    T,
  );
});

describe("a premise.changed at v = 2 the log does not bear out stops apply", () => {
  it(
    "repointed or since outside the operations that give them",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z");
      expect(await stops(() => elsewhere(x, { repointed: [x.ref] }))).toContain(
        "repointed outside a deletion",
      );
      const since = { repointed: [{ ...x.ref, since: u, reason: "plan_changed" }] };
      expect(await stops(() => confirmation(x, since))).toContain(
        "a since outside a cancelled deletion",
      );
    },
    T,
  );

  it(
    "a declaration in another state than the list says, or on another target",
    async () => {
      const x = await declared();
      expect(await stops(() => confirmation(x, { repointed: [x.ref] }))).toContain(
        "the declaration is current already",
      );
      const u = await change(x, "2026-11-10", "z");
      await confirmation(x, { repointed: [x.ref] });
      const again = { changed: [{ ...x.ref, since: u, reason: "plan_changed" }] };
      expect(await stops(() => cancellation(x, again))).toContain(
        "the declaration is changed already",
      );
      const other = { ...x, y: `e_${"9".repeat(26)}` };
      const back = { repointed: [{ ...x.ref, since: u, reason: "plan_changed" }] };
      expect(await stops(() => cancellation(other, back))).toContain("no such declaration");
    },
    T,
  );

  it(
    "a since the operation it names does not give",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z");
      const d = await confirmation(x, { repointed: [x.ref] });
      const back = (since: number, reason: string) =>
        stops(() => cancellation(x, { repointed: [{ ...x.ref, since, reason }] }));
      expect(await back(x.yVer, "plan_changed")).toContain("since not after the position seen");
      // An operation that wrote nothing of the target.
      expect(await back(x.w, "plan_changed")).toContain("did not change the target");
      expect(await back(u, "schema_switched")).toContain("did not change the target");
      expect(await back(u, "deleted")).toContain("did not change the target");
      // The deletion this operation cancels.
      expect(await back(d, "deleted")).toContain("did not change the target");
    },
    T,
  );

  it(
    "since a deletion that touched the target and changed no value (no results), and since its cancellation: applied",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z");
      const base = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE op = $1 AND type = 'write.base'",
          [u],
        );
        return Number(r.rows[0]?.seq);
      });
      // Written over whole: nothing it gave is in effect.
      await change(x, "2026-11-10", "w");
      const self = await next();
      const touching = await append([
        {
          type: "deletion.confirmed",
          blocks: {
            ctx: ctxBlock(),
            target: {
              deletion: D2,
              kind: "privacy",
              due_at: "2026-11-30T00:00:00.000Z",
              sources: [x.evidence],
              origin: "request",
            },
            positions: [
              { seq: base, path: "fields/f2/0" },
              { seq: self, path: "summary" },
            ],
            summary: { hash: "d".repeat(64) },
          },
        },
        { type: "premise.changed", blocks: targets(x, self, { repointed: [x.ref] }) },
      ]);
      expect(await decl()).toMatchObject({ reason: "deleted", since: touching });
      const back = (since: number) => ({ changed: [{ ...x.ref, reason: "deleted", since }] });
      await confirmation(x, { matched: [x.ref] });
      await cancellation(x, back(touching));
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: touching });
      // The deletion cancelled in turn: a mark is since the cancellation, no more since it.
      const cancelled = await cancellation(x, { repointed: [x.ref] }, 1, D2);
      const D3 = `pi_${"6".repeat(16)}`;
      await confirmation(x, { matched: [x.ref] }, 3, D3);
      expect(await stops(() => cancellation(x, back(touching), 2, D3))).toContain(
        "did not change the target",
      );
      await cancellation(x, back(cancelled), 2, D3);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: cancelled });
      await replaysTheSame();
    },
    T,
  );

  it(
    "since the values settled again (values.resettled) on the target: applied; on another row, stops",
    async () => {
      const x = await declared();
      const other = await send({
        sv: 1,
        ops: [{ intent: "insert", table: "entities", set: { b: "o" }, valid_from: "2026-10-01" }],
      });
      const settle = (entity: string) =>
        append([
          {
            type: "values.resettled",
            v: 5,
            blocks: {
              ctx: ctxBlock(),
              target: {},
              "rows/0": { table: "t2", entity, fields: ["f2"] },
            },
          },
        ]);
      const settled = await settle(x.y);
      const another = await settle(other.ops[0].target.entity);
      await confirmation(x, { changed: [{ ...x.ref, reason: "deleted" }] });
      const back = (since: number, reason: string) =>
        cancellation(x, { repointed: [{ ...x.ref, since, reason }] });
      expect(await stops(() => back(another, "correct"))).toContain("did not change the target");
      expect(await stops(() => back(settled, "update"))).toContain("did not change the target");
      await back(settled, "correct");
      expect(await decl()).toMatchObject({ state: "changed", reason: "correct", since: settled });
      await replaysTheSame();
    },
    T,
  );

  it(
    "since a switch a person confirmed, which is not its operation's head: applied",
    async () => {
      const x = await declared();
      const ctx = () =>
        createOpsContext({
          tenant: TENANT,
          actor: USER,
          trigger: null,
          task: null,
          visibility: { kind: "all" },
          idempotency_key_window: 86_400_000,
          idempotency_window: 600_000,
          now: now(),
          confirmation: null,
        });
      const d = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "ledger",
          base_version: 1,
          timezone: "Asia/Shanghai",
          drop_tables: ["entities"],
          tables: [],
        },
      })) as R;
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      });
      const marked = await decl();
      expect(marked).toMatchObject({ state: "changed", reason: "schema_switched" });
      const types = await s.store.read((tx) =>
        tx.query("SELECT type FROM log_events WHERE op = $1 ORDER BY seq", [marked.since] as never),
      );
      expect(types.rows[0]).toEqual({ type: "item.resolved" });
      await confirmation(x, { repointed: [x.ref] });
      await cancellation(x, {
        repointed: [{ ...x.ref, since: marked.since, reason: "schema_switched" }],
      });
      expect(await decl()).toMatchObject({ reason: "schema_switched", since: marked.since });
      await replaysTheSame();
    },
    T,
  );

  it(
    "since another deletion, still pending, that lists the same declaration's time: applied",
    async () => {
      const x = await declared();
      const first = await confirmation(x, { changed: [{ ...x.ref, reason: "deleted" }] });
      await confirmation(x, { repointed: [x.ref] }, 3, D2);
      await cancellation(x, { repointed: [{ ...x.ref, since: first, reason: "deleted" }] }, 2, D2);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: first });
      await replaysTheSame();
    },
    T,
  );
});
