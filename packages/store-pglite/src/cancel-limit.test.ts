// What limits cancelling a deletion besides its own grace period (04-contract-types `CancelLimit`):
// said by its item, its receipt given again and the source list alike, and by the preview before it
// is confirmed; held against what the cancellation then does. Fictional data.

import { cancelDeletion, pending, previewDeletion, sources } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  anchorNow,
  BACK,
  carryOutNow,
  ctx,
  KINDS,
  remove,
  requests,
  row,
  store,
  useStores,
  wait,
} from "./testing/carried-value.fixture.ts";

const T = 240_000;
useStores();

const query = async (sql: string, p: unknown[]): Promise<Any[]> =>
  (await store().read((tx) => tx.query(sql, p as never))).rows as Any[];
const dueOf = async (id: string): Promise<string> =>
  (await query("SELECT due_at FROM deletions WHERE id = $1", [id]))[0].due_at;
const sourceOf = async (said: number): Promise<string> =>
  (
    await query(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%said ${said}.%`],
    )
  )[0].id;
const limitIn = (x: Any) =>
  Object.fromEntries(
    ["cancellable_until", "cancellable_until_by", "uncancellable"]
      .filter((k) => k in x)
      .map((k) => [k, x[k]]),
  );
/** What the item's details say of cancelling `id`, its source's state, alone and listed, the same. */
async function told(id: string, said: number): Promise<Any> {
  const item: Any = await pending(store(), ctx(), { id } as never);
  const source: Any = await sources(store(), ctx(), {
    mode: "get",
    id: await sourceOf(said),
  } as never);
  const state = (source.source ?? source).deletion;
  expect(state).toMatchObject({ state: "pending", item: id });
  expect(limitIn(state)).toEqual(limitIn(item));
  const all: Any = await sources(store(), ctx(), { mode: "list" } as never);
  const listed = all.sources.find((x: Any) => x.deletion?.item === id);
  expect(listed.deletion).toEqual(state);
  expect(item.decisions).toEqual("uncancellable" in item ? [] : ["cancel"]);
  expect(item.expires_at).toBe(await dueOf(id));
  return limitIn(item);
}
/** The kind of the refusal cancelling `id` ends in; undefined: it is cancelled. */
const refusal = (id: string): Promise<string | undefined> =>
  cancelDeletion(store(), anchorNow(), ctx() as never, { id, request: { content: "c" } }).then(
    () => undefined,
    (e: Any) => e.detail?.kind ?? String(e),
  );

describe.each(KINDS)("a table of kind %s", (kind) => {
  it(
    "another deletion of the row due first, clearing what an undo that stays gave back: until then; carried out: no longer, and the cancellation is refused",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await BACK.undo(r);
      await r.set("medlar");
      const b = requests();
      const alone = await previewDeletion(store(), { sources: [await sourceOf(a)] }, {
        now: ctx().now,
      } as never);
      expect(limitIn(alone.preview)).toEqual({});
      const one = await remove(a);
      expect(await told(one, a)).toEqual({});
      wait(3600);
      const limit = { cancellable_until: await dueOf(one), cancellable_until_by: one };
      const before = await previewDeletion(store(), { sources: [await sourceOf(b)] }, {
        now: ctx().now,
      } as never);
      expect(limitIn(before.preview)).toEqual(limit);
      const two = await remove(b);
      expect(await told(two, b)).toEqual(limit);
      // The one due first is not limited by the later one.
      expect(await told(one, a)).toEqual({});
      wait(86_400 - 1800);
      await carryOutNow(one);
      expect(await told(two, b)).toEqual({
        uncancellable: { reason: "row_erased", deletion: one },
      });
      expect(await refusal(two)).toBe("executed_deletion_on_row");
    },
    T,
  );

  it(
    "past its own grace period and not carried out yet: no limit is given, by the item or the source",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await BACK.undo(r);
      await r.set("medlar");
      const b = requests();
      const one = await remove(a);
      wait(3600);
      const two = await remove(b);
      // The limit is there until the deletion itself is due, the other being late too.
      wait(86_400 - 1800);
      expect(await told(two, b)).toEqual({
        cancellable_until: await dueOf(one),
        cancellable_until_by: one,
      });
      wait(3600);
      const item: Any = await pending(store(), ctx(), { id: two } as never);
      expect(item).toMatchObject({ overdue: true, decisions: [] });
      expect(limitIn(item)).toEqual({});
      const got: Any = await sources(store(), ctx(), {
        mode: "get",
        id: await sourceOf(b),
      } as never);
      const all: Any = await sources(store(), ctx(), { mode: "list" } as never);
      const listed = all.sources.find((x: Any) => x.deletion?.item === two);
      for (const x of [(got.source ?? got).deletion, listed.deletion])
        expect(x).toEqual({
          state: "pending",
          item: two,
          expires_at: await dueOf(two),
          overdue: true,
        });
    },
    T,
  );

  it(
    "another deletion of the row due first, clearing nothing the cancellation reads: not limited, before it is carried out and after",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await r.set("medlar");
      const b = requests();
      const one = await remove(a);
      wait(3600);
      const before = await previewDeletion(store(), { sources: [await sourceOf(b)] }, {
        now: ctx().now,
      } as never);
      expect(limitIn(before.preview)).toEqual({});
      const two = await remove(b);
      expect(await told(two, b)).toEqual({});
      wait(86_400 - 1800);
      await carryOutNow(one);
      expect(await told(two, b)).toEqual({});
      expect(await refusal(two)).toBeUndefined();
      expect((await r.read()).values.word).toBe("medlar");
    },
    T,
  );

  it(
    "the one due first cancelled: no limit left, and the other can be cancelled",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await r.set("medlar");
      const b = requests();
      const one = await remove(a);
      wait(3600);
      const two = await remove(b);
      expect(await refusal(one)).toBeUndefined();
      expect(await told(two, b)).toEqual({});
      expect(await refusal(two)).toBeUndefined();
    },
    T,
  );

  it(
    "the row written since: no longer, with the first write; before it, not limited",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      const one = await remove(a);
      expect(await told(one, a)).toEqual({});
      const x = await r.set("plum", { ver: (await r.read()).ver });
      await r.set("sloe");
      expect(await told(one, a)).toEqual({
        uncancellable: { reason: "row_written", op: x.seq },
      });
      expect(await refusal(one)).toBe("ops_after_deletion");
    },
    T,
  );

  it(
    "a write to the row that only waits for a decision counts, one to another row does not",
    async () => {
      const r = await row(kind);
      const seen = r.ver();
      await r.set("quince");
      const a = requests();
      await r.set("medlar");
      const one = await remove(a);
      await r.step({
        intent: "insert",
        ...r.span,
        row: undefined,
        entity: undefined,
        ver: undefined,
        set: { title: "beside", ...(kind === "event" ? { on: "2026-01-05" } : {}) },
      });
      expect(await told(one, a)).toEqual({});
      const x = await r.set("late", { ver: seen, acknowledge: [] });
      expect(await told(one, a)).toEqual({
        uncancellable: { reason: "row_written", op: x.seq },
      });
      expect(await refusal(one)).toBe("ops_after_deletion");
    },
    T,
  );

  it(
    "a deletion to cancel first says until when it can be cancelled itself, by its other rows too; carried out there: no longer",
    async () => {
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await BACK.undo(r);
      await r.set("medlar");
      const b = requests();
      await r.set("sloe");
      const c = requests();
      // Another row, changed twice.
      const beside = (
        await r.step({
          intent: "insert",
          ...r.span,
          row: undefined,
          entity: undefined,
          ver: undefined,
          set: { title: "beside", ...(kind === "event" ? { on: "2026-01-05" } : {}) },
        })
      ).ops[0].target;
      const other = { row: undefined, entity: undefined, ...beside };
      await r.set("damson", other);
      const e = requests();
      const o = await r.set("otherx", other);
      await r.step({ ...other, revert: { undo: o.seq } });
      await r.set("bullace", other);
      const f = requests();
      const z = await remove(e);
      wait(3600);
      const d = await remove(a);
      const y = await remove(b);
      const x = await remove(c, f);
      const first = async (): Promise<Any> =>
        ((await pending(store(), ctx(), { id: d } as never)) as Any).cancel_first;
      // Z touches no row of d: its own limit says nothing of it.
      expect(await told(d, a)).toEqual({});
      expect(await first()).toEqual([
        {
          deletion: x,
          expires_at: await dueOf(x),
          cancellable_until: await dueOf(z),
          cancellable_until_by: z,
        },
        {
          deletion: y,
          expires_at: await dueOf(y),
          cancellable_until: await dueOf(d),
          cancellable_until_by: d,
        },
      ]);
      wait(86_400 - 1800);
      await carryOutNow(z);
      expect((await first())[0]).toEqual({
        deletion: x,
        expires_at: await dueOf(x),
        uncancellable: { reason: "row_erased", deletion: z },
      });
      expect(await refusal(x)).toBe("executed_deletion_on_row");
    },
    T,
  );
});
