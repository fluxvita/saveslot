// A write with premises sent again (04-contract §14 «Exception one»): the same request, its first
// receipt given and nothing written, while what its premises rest on is as that write saw or left
// it; a new request once another write changed a premise and the caller read it.

import { createHash } from "node:crypto";

import {
  createOpsContext,
  encode,
  flushReads,
  issueConnection,
  query,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import {
  AFTER_DUE,
  type Any,
  DeletionHistory,
  TENANT,
} from "./testing/deletion-history.fixture.ts";

const T = 60_000;
const canonicalize = (v: unknown) => encode(v as never).text;
const h = new DeletionHistory();
beforeAll(() => h.open(), T);
afterAll(() => h.close(), T);
afterEach(() => h.end());

const OTHER = `ci_${"3".repeat(26)}` as const;
const FOOD = { table: "keyed", entity_key: { category: "food" } };
const FROM = { valid_from: "2026-11-01" };

beforeEach(async () => {
  await h.begin();
  // Another writer: a connection, registered as any that writes.
  await issueConnection(h.store, ctx() as never, {
    id: OTHER,
    name: "another agent",
    scopes: ["saveslot.read", "saveslot.write"],
    via: "token",
  });
  await schemaDraft(h.store, h.ctx(), {
    document: {
      slot: "money",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "keyed",
          kind: "base",
          description: "a budget for each category over time",
          time: { type: "state", granularity: "date" },
          entity_key: ["category"],
          fields: [
            { name: "category", type: "text", required: true, description: "the category" },
            { name: "amount", type: "integer", description: "how much" },
            { name: "note", type: "text", description: "a note" },
          ],
        },
        {
          name: "jots",
          kind: "base",
          description: "what was decided",
          time: { type: "none" },
          fields: [{ name: "text", type: "text", required: true, description: "the decision" }],
        },
      ],
    },
  } as Any);
}, T);

/** The context of a later moment, for another caller or with other windows. */
const ctx = (o: { actor?: string; window?: number } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: o.actor ?? h.ctx().actor,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: o.window ?? 600_000,
    idempotency_key_window: 86_400_000,
    now: h.now(),
    confirmation: null,
  } as Any);
let said = 0;
const send = (ops: Any[], more: Any = {}): Promise<Any> =>
  write(h.store, ctx(more.as ?? {}), {
    sv: 1,
    evidence: [{ kind: "user_message", text: more.text ?? `said ${++said}` }],
    ops,
    ...(more.key !== undefined ? { idempotency_key: more.key } : {}),
  } as Any);
const read = () => query(h.store, ctx(), { table: "money.keyed" } as Any);
const jots = async (): Promise<number> =>
  ((await query(h.store, ctx(), { table: "money.jots" } as Any)) as Any).rows.length;
const flushing = () =>
  createOpsContext({
    tenant: TENANT,
    actor: "system",
    trigger: "flushReads",
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: h.now(),
    confirmation: null,
  } as Any);
/** The backup put back with its record of reads, which the history's own backup leaves out. */
const restoreWithReads = async () => {
  await flushReads(h.store, flushing());
  const reads = await h.rows<Any>("SELECT * FROM last_read");
  await h.restore(await h.backup());
  await h.store.write((tx) => insertRows(tx as never, "last_read", reads));
};
const setFood = (amount: number, more: Any = {}) =>
  send([{ intent: "update", ...FOOD, set: { category: "food", amount }, ...FROM }], more);
const jot = (premise: Any = FOOD) => ({
  intent: "insert",
  table: "jots",
  set: { text: "as the budget says" },
  premises: [premise],
});

describe("sent again: the first receipt, nothing written", () => {
  const twice = async (ops: Any[], more: Any = {}) => {
    const body = { text: "once", ...more };
    const first = await send(ops, body);
    expect(first.replayed).toBeUndefined();
    const again = await send(ops, body);
    expect({ seq: again.seq, replayed: again.replayed }).toEqual({
      seq: first.seq,
      replayed: true,
    });
    expect(await jots()).toBe(1);
    // As the reads after it make no difference while no one else wrote.
    await read();
    expect((await send(ops, body)).replayed).toBe(true);
    expect(await jots()).toBe(1);
  };
  const change = {
    intent: "update",
    ...FOOD,
    set: { category: "food", amount: 300 },
    ...FROM,
  };

  it("an earlier op creates the entity", () => twice([change, jot()]), T);

  it(
    "an earlier op changes the entity",
    async () => {
      await setFood(1);
      await twice([change, jot()]);
    },
    T,
  );

  it(
    "an earlier op changes it, the premise by its ID",
    async () => {
      const { entity } = (await setFood(1)).ops[0].target;
      await twice([change, jot({ table: "keyed", entity })]);
    },
    T,
  );

  it(
    "an earlier op gives the values it has: the premise rests on the version before",
    async () => {
      await setFood(300);
      await twice([change, jot()]);
    },
    T,
  );

  it(
    "a later op changes the entity",
    async () => {
      await setFood(1);
      await twice([jot(), change]);
    },
    T,
  );

  it(
    "a later op revokes the entity",
    async () => {
      const { entity } = (await setFood(1)).ops[0].target;
      await twice([jot(), { intent: "revoke", table: "keyed", entity }]);
    },
    T,
  );

  it(
    "a restore in between, the entity read under the new count",
    async () => {
      await setFood(1);
      const first = await send([jot()], { text: "once" });
      await h.restore(await h.backup());
      expect(await send([jot()], { text: "once" })).toMatchObject({ seq: first.seq });
      await read();
      expect(await send([jot()], { text: "once" })).toMatchObject({
        seq: first.seq,
        replayed: true,
      });
      expect(await jots()).toBe(1);
    },
    T,
  );

  it(
    "two restores in between, nothing read since",
    async () => {
      await setFood(1);
      const bodies = [[jot()], [change, jot()]];
      for (const body of bodies) {
        const n = bodies.indexOf(body);
        const first = await send(body, { text: `once ${n}` });
        for (let k = 0; k < 2; k++) await h.restore(await h.backup());
        expect(await send(body, { text: `once ${n}` })).toMatchObject({
          seq: first.seq,
          replayed: true,
        });
      }
      expect(await jots()).toBe(2);
    },
    T,
  );

  it(
    "the premise's version given, the entity not written, a row bound by name, an idempotency key",
    async () => {
      const { ops } = await setFood(1);
      const again = async (body: Any[], more: Any = {}) => {
        const n = await jots();
        const first = await send(body, { text: "once", ...more });
        const r = await send(body, { text: "once", ...more });
        expect({ seq: r.seq, replayed: r.replayed }).toEqual({ seq: first.seq, replayed: true });
        expect(await jots()).toBe(n + body.filter((o) => o.table === "jots").length);
      };
      await again([jot()]);
      await again([change, jot({ ...FOOD, ver: ops[0].ver })]);
      await again([
        { ...jot(), premises: undefined, as: "p1" },
        jot({ table: "jots", row: "@p1" }),
      ]);
      await again([{ ...change, set: { category: "food", amount: 7 } }, jot()], { key: "k" });
    },
    T,
  );
});

describe("the premise changed by another write since", () => {
  const change = {
    intent: "update",
    ...FOOD,
    set: { category: "food", amount: 300 },
    ...FROM,
  };
  const ops = [change, jot()];
  /** Another caller's write of the entity, having read it. */
  const other = async (op: Any) => {
    await query(h.store, ctx({ actor: OTHER }), { table: "money.keyed" } as Any);
    return send([{ table: "keyed", ...op }], { as: { actor: OTHER } });
  };
  const changed = () =>
    other({
      intent: "update",
      entity_key: FOOD.entity_key,
      set: { category: "food", amount: 5 },
      ...FROM,
    });
  const again = async (body: Any[]) => send(body, { text: "once" });

  it(
    "read since: a new request; sent once more, that one's receipt",
    async () => {
      const first = await again(ops);
      await changed();
      await read();
      const second = await again(ops);
      expect(second.replayed).toBeUndefined();
      expect(second.seq).toBeGreaterThan(first.seq);
      expect(await jots()).toBe(2);
      const third = await again(ops);
      expect({ seq: third.seq, replayed: third.replayed }).toEqual({
        seq: second.seq,
        replayed: true,
      });
    },
    T,
  );

  it(
    "not read: what the caller saw is as it was, the first receipt",
    async () => {
      const first = await again(ops);
      await changed();
      expect(await again(ops)).toMatchObject({ seq: first.seq, replayed: true });
      expect(await jots()).toBe(1);
    },
    T,
  );

  it(
    "a change made before the write and read only after it: a new request, though the write came later",
    async () => {
      await setFood(1);
      await changed();
      // The premise rests on the caller's own version, not on the change it has not read.
      const first = await again([jot()]);
      expect(await again([jot()])).toMatchObject({ seq: first.seq, replayed: true });
      await read();
      const second = await again([jot()]);
      expect(second.replayed).toBeUndefined();
      expect(await jots()).toBe(2);
    },
    T,
  );

  it(
    "a change made before the write, the write changing the premise too: once read, a new request",
    async () => {
      for (const [n, body] of [ops, [jot(), change]].entries()) {
        await setFood(n + 1);
        const { seq } = await other({
          intent: "update",
          entity_key: FOOD.entity_key,
          set: { category: "food", note: `theirs ${n}` },
          ...FROM,
        });
        const post = () => send(body, { text: `once ${n}` });
        const first = await post();
        const { state } = first.ops.find((o: Any) => o.premises !== undefined).premises[0];
        expect(state).toBe("changed");
        expect(first.seq).toBeGreaterThan(seq);
        expect(await post()).toMatchObject({ seq: first.seq, replayed: true });
        await read();
        const second = await post();
        expect(second.replayed).toBeUndefined();
        expect(second.seq).toBeGreaterThan(first.seq);
        await read();
        expect(await post()).toMatchObject({ seq: second.seq, replayed: true });
      }
      expect(await jots()).toBe(4);
    },
    T,
  );

  it(
    "read before two restores that kept it: a new request, though both versions now read at the restore point",
    async () => {
      await setFood(1);
      const first = await again([jot()]);
      await changed();
      await read();
      for (let n = 0; n < 2; n++) await restoreWithReads();
      const second = await again([jot()]);
      expect(second.replayed).toBeUndefined();
      expect(second.seq).toBeGreaterThan(first.seq);
      expect(await jots()).toBe(2);
    },
    T,
  );

  it(
    "the write's own version read, then two restores: a new request, the version no longer told apart",
    async () => {
      await setFood(1);
      const first = await again(ops);
      await read();
      await restoreWithReads();
      expect(await again(ops)).toMatchObject({ seq: first.seq, replayed: true });
      await restoreWithReads();
      const second = await again(ops);
      expect(second.replayed).toBeUndefined();
      expect(second.seq).toBeGreaterThan(first.seq);
    },
    T,
  );

  it(
    "a row revoked by another: the first receipt until the caller reads it, then a new request",
    async () => {
      const made = await send([{ ...jot(), premises: undefined, set: { text: "a plan" } }]);
      const { row } = made.ops[0].target;
      const body = [jot({ table: "jots", row })];
      const first = await again(body);
      const seeing = (actor?: string) =>
        query(h.store, ctx({ ...(actor !== undefined ? { actor } : {}) }), {
          table: "money.jots",
          include_revoked: true,
        } as Any);
      await seeing(OTHER);
      await send([{ intent: "revoke", table: "jots", row }], { as: { actor: OTHER } });
      expect(await again(body)).toMatchObject({ seq: first.seq, replayed: true });
      await seeing();
      const second = await again(body);
      expect(second.replayed).toBeUndefined();
      expect(second.seq).toBeGreaterThan(first.seq);
    },
    T,
  );

  it(
    "the latest of the writes under the key deleted: neither written again nor passed over",
    async () => {
      // The deletion is of what another op of the request says: one on a row with a premise is
      // refused in this version.
      const said = (text: string) => ({ evidence: [{ kind: "user_message", text }] });
      const body = [
        { ...jot(), premises: undefined, set: { text: "an aside" }, ...said("an aside") },
        { ...jot(), ...said("once") },
      ];
      const post = () =>
        write(h.store, ctx({ window: 90 * 86_400_000 }), {
          sv: 1,
          ops: body,
        } as Any) as Promise<Any>;
      await setFood(1);
      const first = await post();
      await changed();
      await read();
      const second = await post();
      expect(second.seq).toBeGreaterThan(first.seq);
      const [source] = await h.rows<{ source_id: string }>(
        `SELECT s.source_id FROM sources s JOIN log_events e ON e.seq = s.seq
         JOIN log_content c ON c.seq = s.seq AND c.path = 'text'
         WHERE e.op = $1 AND c.body LIKE '%an aside%'`,
        [second.seq],
      );
      const { id, error } = await h.privacySource(source?.source_id as string);
      expect(error).toBeUndefined();
      expect(await post()).toMatchObject({
        replayed: true,
        seq: second.seq,
        original_deleted: { deletion: id },
        ops: [],
      });
      await h.due(AFTER_DUE);
      // Its key went with it (03-deletion «Resending during the grace period»): a new request, never
      // the receipt of the first.
      const n = await jots();
      expect((await post()).replayed).toBeUndefined();
      expect(await jots()).toBe(n + 2);
    },
    T,
  );
});

describe("the keys of before (up to 0.6.0: the version taken by the fallback in the key)", () => {
  /** The key of operation `seq` as recorded with the versions `vers` in it. */
  const recordedBefore = (body: Any, seq: number, vers: readonly string[]) => {
    const content = canonicalize([canonicalize(body), vers]);
    const key = createHash("sha256")
      .update(canonicalize([h.ctx().actor, "tidy", content]))
      .digest("hex");
    return h.store.write((tx) =>
      tx.query("UPDATE request_keys SET key = $1 WHERE op = $2", [key, seq] as never),
    );
  };

  it(
    "a write recorded with it is found; after another's change read since, it is not",
    async () => {
      const made = await setFood(1);
      const body = {
        sv: 1,
        evidence: [{ kind: "user_message", text: "once" }],
        ops: [jot()],
      };
      const first = await send(body.ops, { text: "once" });
      await recordedBefore(body, first.seq, [`0/0:${made.ops[0].ver}`]);
      expect(await send(body.ops, { text: "once" })).toMatchObject({
        seq: first.seq,
        replayed: true,
      });
      await query(h.store, ctx({ actor: OTHER }), { table: "money.keyed" } as Any);
      await setFood(5, { as: { actor: OTHER } });
      await read();
      expect((await send(body.ops, { text: "once" })).replayed).toBeUndefined();
      expect(await jots()).toBe(2);
    },
    T,
  );
});
