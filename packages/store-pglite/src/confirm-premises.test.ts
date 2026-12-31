// What a deletion's confirmation does to the premises of other writes (the decision record
// premises-under-deletion.md §3, §4), by the kernel's own plan and append: the marks set, taken back
// and moved to it, and those it leaves. Each log is replayed into an empty storage as well.
// Fictional text.

import {
  appendCancellation,
  appendDeletion,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  deletionRow,
  eventsOf,
  planCancellation,
  planDeletionOf,
  planWithDerived,
  policySet,
  query,
  readBufferOf,
  reconcileLog,
  resolve,
} from "@fluxvita/saveslot-kernel";
import {
  COMPILED_V1,
  createSlotEvents,
  decodeColumns,
  premiseDelta,
  registerActors,
  replayedReader,
  restoreHistory,
  SLOT,
  slotVersions,
  stateAt,
  targetStateOf,
  writeInTx,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 60_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const CONNECTION = `ci_${"2".repeat(26)}`;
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
const send = async (params: unknown, task: string | null = null, actor = USER): Promise<R> =>
  s.store.write((tx) => writeInTx(tx, { ...opts(task), actor, params } as never));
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

/**
 * A row restated for November on `y`, with `texts` as evidence. `over`: `y` was changed and put back
 * by two other writes before, and the premise names its first version.
 */
async function declared(texts = ["still holds for November"], over = false): Promise<World> {
  const y = await send({
    sv: 1,
    evidence: [{ kind: "user_message", text: "y begins" }],
    ops: [{ intent: "insert", table: "entities", set: { b: "y" }, valid_from: "2026-10-01" }],
  });
  const ver = { now: y.ops[0].ver };
  if (over)
    for (const value of ["x", "y"])
      await change({ y: y.ops[0].target.entity, ver }, "2026-10-01", value);
  const a = await send({ sv: 1, ops: [{ intent: "insert", table: "rows", set: { b: "9" } }] });
  const w = await send({
    sv: 1,
    evidence: texts.map((text) => ({ kind: "user_message", text })),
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
    ver,
    w: w.seq,
    evidence,
    ref: { op: w.seq, i: 0, j: 0 },
  };
}

/** `y` changed from `from` on: marks the premise if its range is reached. */
const change = async (
  x: Pick<World, "y" | "ver">,
  from: string,
  value: string,
  to?: string,
  /** Pointing at its evidence: where the value is there already, it corroborates it. */
  points = false,
): Promise<number> => {
  const r = await send({
    sv: 1,
    evidence: [{ kind: "user_message", text: `y is ${value}` }],
    ops: [
      {
        intent: "update",
        table: "entities",
        entity: x.y,
        ver: x.ver.now,
        set: { b: value },
        valid_from: from,
        ...(to !== undefined ? { valid_to: to } : {}),
        ...(points ? { evidence_by_field: { b: [0] } } : {}),
      },
    ],
  });
  expect(r.pending ?? []).toEqual([]);
  x.ver.now = r.ops[0].ver;
  return r.seq;
};

/** The seq of the evidence of operation `op`. */
const evidenceOf = (op: number, n = 0) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'source.recorded' ORDER BY seq",
      [op],
    );
    return Number(r.rows[n]?.seq);
  });

/** Deletes the evidence of operation `op` as the kernel does; the confirmation's operation. */
const remove = async (op: number): Promise<number> => removeSources([await evidenceOf(op)]);
const removeSources = (sources: readonly number[], id = D1): Promise<number> =>
  s.store.write(async (tx) => {
    const plan = await planWithDerived(
      tx,
      await planDeletionOf(tx, { slot: SLOT, sources: sources as never }),
    );
    const { seq } = await appendDeletion(tx, plan, {
      id,
      dueAt: "2026-11-30T00:00:00.000Z",
      actor: USER as never,
      now: now() as never,
      newId: () => newId("item"),
    });
    return seq;
  });
/** Cancels deletion `id` as the kernel does; the cancellation's operation. */
const cancel = (id = D1): Promise<number> =>
  s.store.write(async (tx) => {
    const plan = await planCancellation(tx, (await deletionRow(tx, id)) as never);
    const { seq } = await appendCancellation(tx, plan, {
      actor: USER as never,
      now: now() as never,
    });
    return seq;
  });
/** The versions of the `premise.changed` events in operation `op`. */
const changedIn = (op: number) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ header: string }>(
      "SELECT header FROM log_events WHERE op = $1 AND type = 'premise.changed'",
      [op],
    );
    return r.rows.map((x) => (JSON.parse(x.header) as { v: number }).v);
  });

const context = () =>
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

/** The version of `y` a read gives now. */
const verNow = async (x: World): Promise<string> => {
  const read: R = await query(s.store, context(), { table: "entities" } as never);
  return read.rows.find((r: R) => r.entity === x.y).ver;
};
/** A row written now with `y` for November as its premise, at `at`, else the version a read gives. */
const declareNow = async (x: World, at?: string) => {
  const ver = at ?? (await verNow(x));
  return send({
    sv: 1,
    ops: [
      {
        intent: "insert",
        table: "rows",
        set: { b: "10" },
        premises: [
          { table: "entities", entity: x.y, ver, valid_during: ["2026-11-01", "2026-12-01"] },
        ],
      },
    ],
  });
};
const declOf = async (op: number) => {
  const r = await s.store.read((tx) =>
    tx.query("SELECT state, reason, since::int FROM premise_decls WHERE op = $1", [op]),
  );
  expect(r.rows).toHaveLength(1);
  return r.rows[0];
};

describe("the marks a deletion's confirmation leaves", () => {
  it(
    "a write that changed the target deleted: the value seen is back, the mark taken off",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      expect(await decl()).toMatchObject({ state: "changed", since: u });
      const d = await remove(u);
      expect(await decl()).toMatchObject({ state: "current", reason: null, since: null });
      expect(await changedIn(d)).toEqual([1]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the value seen deleted: a current one marked, since the deletion",
    async () => {
      const x = await declared();
      const d = await remove(x.yVer);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      expect(await changedIn(d)).toEqual([1]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a change outside the range declared: left alone",
    async () => {
      const x = await declared();
      const u = await change(x, "2027-01-10", "z", "2027-01-20");
      const d = await remove(u);
      expect(await decl()).toMatchObject({ state: "current" });
      expect(await changedIn(d)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the write the mark is since deleted, written over by another: moved, no value changed",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      await change(x, "2026-11-10", "w", "2026-11-20");
      expect(await decl()).toMatchObject({ state: "changed", since: u });
      const d = await remove(u);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      expect(await changedIn(d)).toEqual([2]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the write between deleted, the one the mark is since only repeating the value before it: moved",
    async () => {
      const x = await declared();
      await change(x, "2026-11-01", "z", "2026-12-01");
      const between = await change(x, "2026-11-01", "q", "2026-12-01");
      // A premise on `q`: changed by the write that puts `z` back.
      const other = await declareNow(x);
      const since = await change(x, "2026-11-01", "z", "2026-12-01", true);
      expect(await declOf(other.seq)).toMatchObject({ reason: "retroactive", since });
      const d = await remove(between);
      expect(await declOf(other.seq)).toEqual({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
    },
    T,
  );

  it(
    "the value seen being deleted, a write putting the same value there does not take the mark back",
    async () => {
      const x = await declared();
      const seen = await change(x, "2026-11-01", "z", "2026-12-01");
      const other = await declareNow(x);
      const d = await remove(seen);
      const mark = { state: "changed", reason: "deleted", since: d };
      expect(await declOf(other.seq)).toEqual(mark);
      x.ver.now = await verNow(x);
      await change(x, "2026-11-01", "z", "2026-12-01");
      expect(await declOf(other.seq)).toEqual(mark);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a later write deleted, still not as seen: moved, as the value on the range changed",
    async () => {
      const x = await declared();
      await change(x, "2026-11-10", "z", "2026-11-20");
      const w = await change(x, "2026-11-12", "w", "2026-11-14");
      const d = await remove(w);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
    },
    T,
  );

  it(
    "another write deleted, outside the range: a mark keeps what it is since",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const w = await change(x, "2027-01-10", "w", "2027-01-20");
      const d = await remove(w);
      expect(await decl()).toMatchObject({ state: "changed", reason: "plan_changed", since: u });
      expect(await changedIn(d)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a value seen that a deletion takes, given by another write as well", () => {
  it(
    "the write that changed it deleted too: as seen, but not to be told so: not taken back",
    async () => {
      const x = await declared(undefined, true);
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const d = await removeSources([await evidenceOf(x.yVer), await evidenceOf(u)]);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
    },
    T,
  );

  it(
    "its business time taken by an earlier deletion already: a current one left alone",
    async () => {
      const x = await declared(["still holds for November", "said once more"], true);
      await removeSources([await evidenceOf(x.w, 0)]);
      expect(await decl()).toMatchObject({ state: "current" });
      const d = await removeSources([await evidenceOf(x.w, 1), await evidenceOf(x.yVer)], D2);
      expect(await decl()).toMatchObject({ state: "current" });
      expect(await changedIn(d)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the same in one deletion: marked",
    async () => {
      const x = await declared(undefined, true);
      const d = await removeSources([await evidenceOf(x.w), await evidenceOf(x.yVer)]);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
    },
    T,
  );
});

// Seen without a value because a write took the one there was away: that write deleted, the stretch
// is not to be told as seen, though it is emptied again (02-integrity «Detection»: the content of
// the cell at the version seen is deleted).
describe("no value seen, by a write that a deletion takes", () => {
  const NOVEMBER = { valid_from: "2026-11-01", valid_to: "2026-12-01" };
  /** The write emptying `c` for November, `b` there all the same, and a premise on `c`; then it deleted. */
  const emptied = async (how: "revoke" | "revoke confirmed" | "undo") => {
    const start = await send({
      sv: 1,
      evidence: [{ kind: "user_message", text: "y begins" }],
      ops: [
        {
          intent: "insert",
          table: "entities",
          set: { b: "y", ...(how === "undo" ? {} : { c: "k" }) },
          valid_from: "2026-10-01",
        },
      ],
    });
    const entity = start.ops[0].target.entity;
    let ver = start.ops[0].ver;
    // Read in October: a revoke leaves no row in November.
    const seen = async () => {
      const read: R = await query(s.store, context(), {
        table: "entities",
        entity,
        valid_at: "2026-10-15",
      } as never);
      ver = read.rows[0].ver;
    };
    const say = async (text: string, op: R, actor = USER) => {
      const params = {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ table: "entities", entity, ver, ...op }],
      };
      const r = await send(params, null, actor);
      for (const i of r.pending ?? [])
        await resolve(s.store, context(), {
          id: i.id,
          item_ver: i.item_ver,
          decision: "confirm",
        } as never);
      await seen();
      return r;
    };
    let taking: R;
    if (how !== "undo") {
      // A connection's revoke of what the user wrote waits for the user where the policy says so
      // (04-write-and-read «Undoing a write (undo)»).
      if (how === "revoke confirmed") {
        await registerActors(s.store, [CONNECTION]);
        await policySet(s.store, context(), {
          slot: COMPILED.name,
          undo_revoke_others: "user_confirms",
        } as never);
      }
      const by = how === "revoke" ? USER : CONNECTION;
      taking = await say("not in November", { intent: "revoke", ...NOVEMBER }, by);
      await say("b again", { intent: "update", set: { b: "y" }, ...NOVEMBER });
      expect(taking.pending ?? []).toHaveLength(how === "revoke" ? 0 : 1);
    } else {
      const given = await say("c for November", { intent: "update", set: { c: "k" }, ...NOVEMBER });
      taking = await say("not so", { intent: "correct", revert: { undo: given.seq } });
    }
    const rests = await send({
      sv: 1,
      ops: [
        {
          intent: "insert",
          table: "rows",
          set: { b: "9" },
          premises: [
            {
              table: "entities",
              entity,
              ver,
              fields: ["c"],
              valid_during: ["2026-11-01", "2026-12-01"],
            },
          ],
        },
      ],
    });
    expect(await declOf(rests.seq)).toMatchObject({ state: "current" });
    const d = await remove(taking.seq);
    // An undo rests on the operation it takes back, not on its words: deleted, they leave it as it is.
    const mark =
      how !== "undo"
        ? { state: "changed", reason: "deleted", since: d }
        : { state: "current", reason: null, since: null };
    expect(await declOf(rests.seq)).toEqual(mark);
    await seen();
    return { mark, say, op: rests.seq };
  };

  it.each(["revoke", "revoke confirmed", "undo"] as const)(
    "a %s: emptied again, what the deletion left stays",
    async (how) => {
      const x = await emptied(how);
      await x.say("no c after all", { intent: "update", set: { c: null }, ...NOVEMBER });
      expect(await declOf(x.op)).toEqual(x.mark);
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion that takes the premise's business time", () => {
  it(
    "nothing else changed: over the whole time line as it was seen, left alone",
    async () => {
      const x = await declared();
      const d = await remove(x.w);
      expect(await decl()).toMatchObject({ state: "current" });
      expect(await changedIn(d)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a change before outside its range now counts: marked, since the deletion",
    async () => {
      const x = await declared();
      await change(x, "2027-01-10", "z", "2027-01-20");
      expect(await decl()).toMatchObject({ state: "current" });
      const d = await remove(x.w);
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d });
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion cancelled: the marks as if it had never been confirmed", () => {
  it(
    "a mark it took off: back, since the write that made the change",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const was = await decl();
      await remove(u);
      const c = await cancel();
      expect(await decl()).toEqual(was);
      expect(await changedIn(c)).toEqual([2]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a mark it made: off",
    async () => {
      const x = await declared();
      const was = await decl();
      await remove(x.yVer);
      const c = await cancel();
      expect(await decl()).toEqual(was);
      expect(await changedIn(c)).toEqual([1]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a mark it moved: back to the write it was since",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      await change(x, "2026-11-10", "w", "2026-11-20");
      const was = await decl();
      expect(was.since).toBe(u);
      await remove(u);
      await cancel();
      expect(await decl()).toEqual(was);
      await replaysTheSame();
    },
    T,
  );

  it(
    "its range given back: since the write that changed it there, not the one outside before",
    async () => {
      const x = await declared();
      await remove(x.w);
      const outside = await change(x, "2027-01-10", "z", "2027-01-20");
      expect(await decl()).toMatchObject({ state: "changed", since: outside });
      const inside = await change(x, "2026-11-10", "w", "2026-11-20");
      expect(await decl()).toMatchObject({ since: outside });
      const c = await cancel();
      expect(await decl()).toMatchObject({
        state: "changed",
        reason: "plan_changed",
        since: inside,
      });
      expect(await changedIn(c)).toEqual([2]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "its range given back, a change outside it only: taken back",
    async () => {
      const x = await declared();
      await remove(x.w);
      await change(x, "2027-01-10", "z", "2027-01-20");
      expect(await decl()).toMatchObject({ state: "changed" });
      await cancel();
      expect(await decl()).toMatchObject({ state: "current" });
      await replaysTheSame();
    },
    T,
  );

  it(
    "two deletions taking its business time, one cancelled: over the whole time line still, since the other",
    async () => {
      const x = await declared(["still holds for November", "said once more"]);
      await change(x, "2027-01-10", "z", "2027-01-20");
      const d1 = await removeSources([await evidenceOf(x.w, 0)]);
      expect(await decl()).toMatchObject({ reason: "deleted", since: d1 });
      const d2 = await removeSources([await evidenceOf(x.w, 1)], D2);
      expect(await decl()).toMatchObject({ since: d1 });
      await cancel();
      expect(await decl()).toMatchObject({ state: "changed", reason: "deleted", since: d2 });
      await cancel(D2);
      expect(await decl()).toMatchObject({ state: "current" });
      await replaysTheSame();
    },
    T,
  );

  it(
    "a mark before it that came from a deletion cancelled since: off, not put back",
    async () => {
      const x = await declared(undefined, true);
      const u = await change(x, "2027-01-10", "z", "2027-01-20");
      const d1 = await removeSources([await evidenceOf(x.w)]);
      expect(await decl()).toMatchObject({ reason: "deleted", since: d1 });
      await removeSources([await evidenceOf(u)], D2);
      await cancel();
      await cancel(D2);
      expect(await decl()).toMatchObject({ state: "current" });
      await replaysTheSame();
    },
    T,
  );

  it.each([
    ["the first confirmed first", [D1, D2]],
    ["the last confirmed first", [D2, D1]],
  ])(
    "two deletions on the target, cancelled %s: since the write",
    async (_what, order) => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const was = await decl();
      await removeSources([await evidenceOf(u)]);
      await removeSources([await evidenceOf(x.yVer)], D2);
      for (const id of order) await cancel(id);
      expect(await decl()).toEqual(was);
      expect(was.since).toBe(u);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the deletion between brings back the value seen, once the first is cancelled: taken off",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const was = await decl();
      await removeSources([await evidenceOf(x.yVer)]);
      await removeSources([await evidenceOf(u)], D2);
      expect(await decl()).toMatchObject({ state: "changed" });
      // What the second left in the version table has no value of the first: not what counts here.
      await cancel();
      expect(await decl()).toMatchObject({ state: "current" });
      await cancel(D2);
      expect(await decl()).toEqual(was);
      await replaysTheSame();
    },
    T,
  );

  it(
    "declared while the deletion is pending, on the value it left: marked once that is taken back",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      await remove(u);
      const w = await declareNow(x);
      expect(await declOf(w.seq)).toMatchObject({ state: "current" });
      const c = await cancel();
      expect(await declOf(w.seq)).toEqual({ state: "changed", reason: "deleted", since: c });
      await replaysTheSame();
    },
    T,
  );

  it(
    "declared on a version before the write a pending deletion takes: since that write, once cancelled",
    async () => {
      const x = await declared();
      const before = x.ver.now;
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      await remove(u);
      const w = await declareNow(x, before);
      expect(await declOf(w.seq)).toMatchObject({ state: "current" });
      await cancel();
      expect(await declOf(w.seq)).toEqual({ state: "changed", reason: "plan_changed", since: u });
      await replaysTheSame();
    },
    T,
  );

  it(
    "a write between, taken by a later deletion that brings back the value seen: off",
    async () => {
      const x = await declared();
      await remove(x.w);
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      await removeSources([await evidenceOf(u)], D2);
      await cancel();
      expect(await decl()).toMatchObject({ state: "current", since: null });
      await replaysTheSame();
    },
    T,
  );

  it(
    "declared while a deletion elsewhere on the row is pending: left alone when that is cancelled",
    async () => {
      const x = await declared();
      const u = await change(x, "2027-01-10", "z", "2027-01-20");
      await remove(u);
      const w = await declareNow(x);
      await cancel();
      expect(await declOf(w.seq)).toMatchObject({ state: "current" });
      await replaysTheSame();
    },
    T,
  );

  it.each(["confirmed", "cancelled"])(
    "another declaration's date alone taken, the row not touched: this one's mark stays, %s",
    async (how) => {
      const x = await declared();
      const before = x.ver.now;
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      let w: number;
      if (how === "confirmed") {
        // Its mark is since a write a deletion has taken: only one that touches the row moves it.
        await change(x, "2026-11-10", "w", "2026-11-20");
        await remove(u);
        w = (await declareNow(x, before)).seq;
      } else {
        await remove(x.w);
        await removeSources([await evidenceOf(u)], D2);
        const during = await verNow(x);
        await cancel(D2);
        w = (await declareNow(x, during)).seq;
      }
      const mark = await declOf(w);
      expect(mark).toMatchObject({ state: "changed" });
      if (how === "confirmed") await removeSources([await evidenceOf(x.w)], D2);
      else await cancel();
      expect(await declOf(w)).toEqual(mark);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the values replayed are the version table's, where no deletion is left out",
    async () => {
      const x = await declared();
      const u = await change(x, "2026-11-10", "z", "2026-11-20");
      const w = await change(x, "2026-11-15", "w");
      const d1 = await removeSources([await evidenceOf(u)]);
      const d2 = await removeSources([await evidenceOf(x.yVer)], D2);
      const table = COMPILED.tables[1] as never;
      await s.store.read(async (tx) => {
        const read = await replayedReader(
          tx,
          SLOT,
          table,
          x.y,
          await slotVersions(tx, SLOT),
          await restoreHistory(tx),
        );
        for (const v of [x.yVer, u, w, d1, d2]) {
          const stored = await stateAt(tx, table, x.y, v, { decode: decodeColumns });
          const state = await read(v);
          expect(state, `after ${v}`).toBeDefined();
          const replayed = targetStateOf(state as never);
          expect(premiseDelta(stored, replayed, {}), `after ${v}`).toEqual([]);
        }
      });
    },
    T,
  );
});
