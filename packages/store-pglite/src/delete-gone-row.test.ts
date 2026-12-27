// A row or entity a deletion took away whole stays away once the deletion is carried out: a write
// naming it by its ID is `not_found` (03-deletion «Writes after the deletion is carried out»).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelDeletion } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Clock,
  clock,
  contextOf,
  KINDS,
  type Tenant,
  tenantOf,
  undoOn,
  writeOn,
} from "./testing/gone-row.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
let live: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
let dir: string;
let now: Clock;
let t: Tenant;
let cancel: (id: string) => Promise<unknown>;

beforeAll(async () => {
  live = await openReusable("saveslot-gone-row-live-");
  scratch = await openReusable("saveslot-gone-row-scratch-");
  spare = await openReusable("saveslot-gone-row-spare-");
}, T);
afterAll(async () => {
  for (const s of [live, scratch, spare]) await s?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-gone-row-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  now = clock("2026-11-10T08:00:00.000Z");
  t = tenantOf(live.store, anchor, now);
  cancel = (id) =>
    cancelDeletion(live.store, anchor, contextOf(now()), {
      id,
      request: { content: `cancel ${id}` },
    } as never);
  await t.setUp();
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const thrown = async (f: () => Promise<unknown>) => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    return { code: x.code, ...x.detail };
  }
  return "accepted";
};
const ROLLBACK = Symbol("rollback");
/** `f`, with every write it makes rolled back: only its answer is kept. */
const dry = async <R>(f: () => Promise<R>): Promise<R> => {
  // biome-ignore lint/suspicious/noExplicitAny: the store's method replaced for the call
  const store = live.store as any;
  const real = store.write;
  let value: unknown;
  store.write = async (fn: (tx: unknown) => Promise<unknown>) => {
    try {
      await real.call(store, async (tx: unknown) => {
        value = await fn(tx);
        throw ROLLBACK;
      });
    } catch (e) {
      if (e !== ROLLBACK) throw e;
    }
    return value;
  };
  try {
    return await f();
  } finally {
    store.write = real;
  }
};
const tail = async () =>
  Number(
    (
      (await live.store.read((tx) => tx.query("SELECT max(seq) AS n FROM log_events"))).rows[0] as {
        n: unknown;
      }
    ).n,
  );
const goneAs = (kind: string, more: object = {}) => ({
  code: "not_found",
  reason: kind === "state" ? "entity" : "row",
  param: "ops/0",
  ...more,
});

describe.each(KINDS)("on a table of time %s", (kind) => {
  it(
    "every write by its ID is not_found: naming the deletion while it can be cancelled, and not once it is carried out",
    async () => {
      const r = await t.row(kind);
      const id = await t.remove(r.words);
      const writes = {
        revoke: () => writeOn(t, r, "revoke"),
        update: () => writeOn(t, r, "update"),
        correct: () => writeOn(t, r, "correct"),
        "undo of B": () => undoOn(t, r, r.b),
        "undo of A": () => undoOn(t, r, r.a),
      };
      const at = await tail();
      for (const [name, f] of Object.entries(writes))
        expect([name, await thrown(f)]).toEqual([name, goneAs(kind, { deletions: [id] })]);
      expect(await tail()).toBe(at);
      expect(await t.carryOut()).toEqual([id]);
      const after = await tail();
      for (const [name, f] of Object.entries(writes))
        expect([name, await thrown(f)]).toEqual([name, goneAs(kind)]);
      expect(await tail()).toBe(after);
      expect(await t.shown(kind)).toEqual([]);
      // Said again, it is another row.
      const again = await t.row(kind);
      expect(again.on).not.toEqual(r.on);
      expect(await t.shown(kind)).toHaveLength(1);
      await replaysAsLive(live.store, scratch, spare, { exportedAt: now() });
    },
    T,
  );

  it(
    "a revoked row, nothing of its values deleted: undoing the revoke brings it back",
    async () => {
      const r = await t.row(kind);
      const revoke = await writeOn(t, r, "revoke");
      await t.remove(revoke.words);
      await t.carryOut();
      expect(await t.shown(kind)).toEqual([]);
      await undoOn(t, r, revoke.seq);
      expect(await t.shown(kind)).toHaveLength(1);
    },
    T,
  );

  it(
    "a revoked row whose optional value was deleted comes back without it",
    async () => {
      const r = await t.row(kind);
      const more = await writeOn(t, r, "update");
      const revoke = await writeOn(t, r, "revoke");
      await t.remove(more.words);
      await t.carryOut();
      await undoOn(t, r, revoke.seq);
      expect((await t.shown(kind))[0]?.values.place).toBe("north");
    },
    T,
  );

  it(
    "a revoked row whose required value was deleted since: not_found, for the undo that would not bring it back and for any other write",
    async () => {
      const r = await t.row(kind);
      const revoke = await writeOn(t, r, "revoke");
      const { ver } = revoke.op as { ver: string };
      const id = await t.remove(r.words);
      // The same with the deletion pending, when it is named, and carried out.
      const refused = async (more: object) => {
        const at = await tail();
        expect(await thrown(() => undoOn(t, r, revoke.seq))).toEqual(goneAs(kind, more));
        for (const w of ["revoke", "update", "correct"] as const)
          for (const seen of [ver, r.ver])
            expect([w, seen, await thrown(() => writeOn(t, r, w, seen))]).toEqual([
              w,
              seen,
              goneAs(kind, more),
            ]);
        expect(await tail()).toBe(at);
      };
      await refused({ deletions: [id] });
      await t.carryOut();
      await refused({});
    },
    T,
  );

  it(
    "a revoked row whose required value was deleted since, the deletion cancelled: revoked as before, and undoing that brings it back",
    async () => {
      const r = await t.row(kind);
      const revoke = await writeOn(t, r, "revoke");
      await cancel(await t.remove(r.words));
      expect(await t.shown(kind)).toEqual([]);
      await undoOn(t, r, revoke.seq);
      expect((await t.shown(kind))[0]?.values.amount).toBe("12");
    },
    T,
  );

  it.each(["pending", "carried out"])(
    "a revoke in effect only by the deletion, %s: the row is written as a revoked one",
    async (state) => {
      const r = await t.row(kind);
      const later = await writeOn(t, r, "correct");
      await writeOn(t, r, "revoke", `v${r.b}.0`);
      await t.remove(later.words);
      if (state === "carried out") await t.carryOut();
      expect(await t.shown(kind)).toEqual([]);
      if (kind !== "state") {
        expect(await thrown(() => writeOn(t, r, "correct"))).toMatchObject({ code: "revoked" });
        return;
      }
      const w = await writeOn(t, r, "correct");
      expect(w.op.fields.amount).toMatchObject([{ result: "applied" }]);
    },
    T,
  );

  it.each(["pending", "carried out"])(
    "a revoked row, all the write that created it gave deleted and a later write giving it whole, %s: revoked, and undoing that brings it back",
    async (state) => {
      const r = await t.row(kind);
      const later = await t.send(`meals_${kind}`, {
        ...r.on,
        intent: "correct",
        ...(kind === "state" ? { valid_from: "2026-10-01" } : {}),
        set: { amount: "15", name: "supper", ...(kind === "event" ? { on: "2026-10-06" } : {}) },
      });
      expect([later.op.fields.amount].flat()).toMatchObject([{ result: "applied" }]);
      const revoke = await writeOn(t, r, "revoke");
      const id = await t.remove(r.words, r.nameWords);
      if (state === "carried out") await t.carryOut();
      expect(await t.shown(kind)).toEqual([]);
      if (kind !== "state")
        expect(await thrown(() => writeOn(t, r, "correct", revoke.op.ver))).toMatchObject({
          code: "revoked",
        });
      if (state === "pending") {
        // No undo on a row a pending deletion affects: once carried out, or cancelled.
        expect(await thrown(() => undoOn(t, r, revoke.seq))).toMatchObject({
          reason: "pending_deletion_target",
          deletions: [id],
        });
        return;
      }
      await undoOn(t, r, revoke.seq);
      expect((await t.shown(kind))[0]?.values).toMatchObject({ amount: "15", name: "supper" });
    },
    T,
  );

  it(
    "a revoke that waited as a conflict and is in effect only by the deletion: the row is revoked, and undoing that brings it back",
    async () => {
      const r = await t.row(kind);
      const later = await writeOn(t, r, "correct");
      const revoke = await writeOn(t, r, "revoke", `v${r.b}.0`);
      expect(revoke.op.status).not.toBe("applied");
      expect(await t.shown(kind)).toHaveLength(1);
      await t.remove(later.words);
      await t.carryOut();
      expect(await t.shown(kind)).toEqual([]);
      await undoOn(t, r, revoke.seq);
      expect((await t.shown(kind))[0]?.values.amount).toBe("12");
    },
    T,
  );

  it(
    "two deletions that each take it away, one carried out: not_found, the pending one not named",
    async () => {
      const r = await t.row(kind);
      const first = await t.remove(r.words);
      now.pass(0.5);
      const second = await t.remove(r.nameWords);
      expect(await thrown(() => writeOn(t, r, "update"))).toEqual(
        goneAs(kind, { deletions: [first, second] }),
      );
      expect(await t.carryOut(0.6)).toEqual([first]);
      const at = await tail();
      expect(await thrown(() => writeOn(t, r, "update"))).toEqual(goneAs(kind));
      expect(await thrown(() => undoOn(t, r, r.b))).toEqual(goneAs(kind));
      expect(await tail()).toBe(at);
      expect(await t.carryOut()).toEqual([second]);
      expect(await thrown(() => writeOn(t, r, "correct"))).toEqual(goneAs(kind));
    },
    T,
  );

  it(
    "the deletion that took it away cancelled, the one confirmed meanwhile carried out: not_found",
    async () => {
      const r = await t.row(kind);
      const first = await t.remove(r.words);
      now.pass(0.5);
      const second = await t.remove(r.nameWords);
      await cancel(first);
      expect(await t.carryOut()).toEqual([second]);
      for (const w of ["revoke", "update", "correct"] as const)
        expect([w, await thrown(() => writeOn(t, r, w))]).toEqual([w, goneAs(kind)]);
    },
    T,
  );

  it(
    "no row is in the log that never existed: an insertion leaving out a required field is refused whole",
    async () => {
      const at = await tail();
      const answer = await thrown(() =>
        t.send(`meals_${kind}`, {
          intent: "insert",
          ...(kind === "state" ? { valid_from: "2026-10-01" } : {}),
          set: { amount: "12", ...(kind === "event" ? { on: "2026-10-05" } : {}) },
        }),
      );
      expect(answer).toMatchObject({ code: "validation_failed" });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "revoked, and nothing of it deleted: the ordinary rules, whatever was deleted elsewhere",
    async () => {
      const r = await t.row(kind);
      const other = await t.row(kind);
      const revoke = await writeOn(t, r, "revoke");
      const { ver } = revoke.op as { ver: string };
      const write = () => writeOn(t, r, "correct", ver);
      const undoAndRevoke = async () => {
        const undone = await undoOn(t, r, revoke.seq);
        const again = await writeOn(t, r, "revoke", undone.op.ver as string);
        return again.op.ver as string;
      };
      if (kind !== "state") expect(await thrown(write)).toMatchObject({ code: "revoked" });
      const next = await undoAndRevoke();
      await t.remove(other.words);
      await t.carryOut();
      const late = await thrown(() => writeOn(t, r, "correct", next));
      if (kind === "state") {
        expect(late).toBe("accepted");
        expect(await t.shown(kind)).toHaveLength(1);
      } else expect(late).toMatchObject({ code: "revoked" });
    },
    T,
  );

  it(
    "a deletion that leaves it there, carried out: written as usual",
    async () => {
      const r = await t.row(kind);
      await t.remove(r.laterWords);
      await t.carryOut();
      expect(await t.shown(kind)).toHaveLength(1);
      await writeOn(t, r, "revoke");
      expect(await t.shown(kind)).toEqual([]);
    },
    T,
  );
});

describe.each(KINDS)("a row held up by two later writes, on a table of time %s", (kind) => {
  const table = `meals_${kind}`;
  /** Each required field given by a write of its own after the insert, so none of them creates it. */
  const heldUp = async () => {
    const r = await t.row(kind);
    const give = (set: object) =>
      t.send(table, {
        ...r.on,
        intent: "correct",
        set,
        ...(kind === "state" ? { valid_from: "2026-10-01" } : {}),
      });
    await give({ name: "supper", ...(kind === "event" ? { on: "2026-10-06" } : {}) });
    const revoke = await writeOn(t, r, "revoke");
    const undo = await undoOn(t, r, revoke.seq);
    await give({ amount: "15" });
    return { r, undo };
  };
  const inserted = (r: { words: string; nameWords: string }) => [r.words, r.nameWords];

  it(
    "its insert and an undo of a revoke deleted: read, and written to, before and after the execution",
    async () => {
      const { r, undo } = await heldUp();
      await t.remove(...inserted(r), undo.words);
      const values = (await t.shown(kind)).map((x) => [x.values.name, x.values.amount]);
      const pending = await thrown(() => dry(() => writeOn(t, r, "correct")));
      await t.carryOut();
      expect((await t.shown(kind)).map((x) => [x.values.name, x.values.amount])).toEqual(values);
      const after = await thrown(() => dry(() => writeOn(t, r, "correct")));
      expect({ values, pending, after }).toEqual({
        values: [["supper", "15"]],
        pending: "accepted",
        after: "accepted",
      });
      await writeOn(t, r, "correct");
      await replaysAsLive(live.store, scratch, spare, { exportedAt: now() });
    },
    T,
  );

  it(
    "revoked again, then its insert deleted: a revoked row, before and after the execution",
    async () => {
      const { r } = await heldUp();
      const again = await writeOn(t, r, "revoke");
      await t.remove(...inserted(r));
      expect(await t.shown(kind)).toEqual([]);
      const correct = () => thrown(() => dry(() => writeOn(t, r, "correct", again.op.ver)));
      const undo = () => thrown(() => dry(() => undoOn(t, r, again.seq)));
      const pending = await correct();
      expect(await undo()).toMatchObject({ reason: "pending_deletion_target" });
      await t.carryOut();
      expect(await correct()).toEqual(pending);
      expect(pending).not.toMatchObject({ code: "not_found" });
      expect(await undo()).toBe("accepted");
    },
    T,
  );
});

describe("on a state table", () => {
  it(
    "revoked over a part, the rest deleted: not_found, the revoke left in effect not being the cause",
    async () => {
      const r = await t.row("state");
      await t.send("meals_state", { ...r.on, intent: "revoke", valid_from: "2026-11-01" });
      await t.remove(r.words);
      await t.carryOut();
      expect(await thrown(() => writeOn(t, r, "correct"))).toEqual(goneAs("state"));
    },
    T,
  );

  it(
    "a value given later and undone is none: with the first one deleted, not_found",
    async () => {
      const r = await t.row("state");
      const later = await writeOn(t, r, "correct");
      const undo = await undoOn(t, r, later.seq);
      expect((await t.shown("state"))[0]?.values.amount).toBe("12");
      const id = await t.remove(r.words);
      const refused = async (more: object) => {
        expect(await t.shown("state")).toEqual([]);
        expect(await thrown(() => writeOn(t, r, "correct"))).toEqual(goneAs("state", more));
        expect(await thrown(() => undoOn(t, r, undo.seq))).toEqual(goneAs("state", more));
      };
      await refused({ deletions: [id] });
      await t.carryOut();
      await refused({});
    },
    T,
  );

  it(
    "by its key, which nobody holds then: a write creates another entity",
    async () => {
      const key = { entity_key: { name: "food" } };
      const insert = () =>
        t.send(
          "budgets",
          { ...key, intent: "update", valid_from: "2026-10-01", set: { amount: "12" } },
          undefined,
          { evidence: "the budget is called food", by: { amount: [0], name: [1], valid: [1] } },
        );
      const a = await insert();
      await t.remove(a.words);
      await t.carryOut();
      expect(await thrown(() => t.send("budgets", { ...key, intent: "revoke" }))).toMatchObject({
        code: "not_found",
        reason: "entity",
      });
      const again = await insert();
      expect(again.op.target.entity).not.toBe(a.op.target.entity);
      expect(await t.shown("budgets")).toHaveLength(1);
    },
    T,
  );

  it(
    "by its key, the entity revoked before its amount was deleted: nobody holds it, a write creates another entity",
    async () => {
      const key = { entity_key: { name: "food" } };
      const over = { valid_from: "2026-10-01" };
      const a = await t.send(
        "budgets",
        { ...key, intent: "update", ...over, set: { amount: "12" } },
        undefined,
        { evidence: "the budget is called food", by: { amount: [0], name: [1], valid: [1] } },
      );
      const on = { entity: a.op.target.entity as string };
      const revoke = await t.send("budgets", { ...on, intent: "revoke" });
      await t.remove(a.words);
      await t.carryOut();
      expect(
        await thrown(() => t.send("budgets", { ...on, revert: { undo: revoke.seq } })),
      ).toEqual(goneAs("state"));
      const again = await t.send("budgets", {
        ...key,
        intent: "update",
        ...over,
        set: { amount: "15" },
      });
      expect(again.op.target.entity).not.toBe(on.entity);
      expect(await t.shown("budgets")).toHaveLength(1);
    },
    T,
  );

  it(
    "by its key, the entity revoked before its amount was deleted, the deletion pending: another entity, and after the cancellation the key locates one once the other is revoked",
    async () => {
      const key = { entity_key: { name: "food" } };
      const over = { valid_from: "2026-10-01" };
      const put = (amount: string) => ({ ...key, intent: "update", ...over, set: { amount } });
      const a = await t.send("budgets", put("12"), undefined, {
        evidence: "the budget is called food",
        by: { amount: [0], name: [1], valid: [1] },
      });
      const on = { entity: a.op.target.entity as string };
      const revoke = await t.send("budgets", { ...on, intent: "revoke" });
      const id = await t.remove(a.words);
      expect(
        await thrown(() => t.send("budgets", { ...on, revert: { undo: revoke.seq } })),
      ).toEqual(goneAs("state", { deletions: [id] }));
      const again = await t.send("budgets", put("15"));
      const other = again.op.target.entity as string;
      expect(other).not.toBe(on.entity);
      expect(JSON.stringify(again.op)).not.toContain(on.entity);
      await cancel(id);
      // The first is revoked as before: the key locates the only one with a value.
      expect((await t.send("budgets", put("16"))).op.target.entity).toBe(other);
      await t.send("budgets", { ...on, revert: { undo: revoke.seq } });
      expect(await thrown(() => t.send("budgets", put("17")))).toMatchObject({
        code: "invalid_argument",
        reason: "entity_key_shared",
        entities: [on.entity, other].sort(),
      });
      await t.send("budgets", { entity: other, intent: "revoke" });
      expect((await t.send("budgets", put("18"))).op.target.entity).toBe(on.entity);
      await replaysAsLive(live.store, scratch, spare, { exportedAt: now() });
    },
    T,
  );
});
