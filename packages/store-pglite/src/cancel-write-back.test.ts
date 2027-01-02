// Cancelling the deletion of a write that was undone brings the undo's write-back back
// (09-event-format §5.9 «Which items are restated» item 1): given again where the block the log last
// gave it is listed by another deletion still pending. And what a caller is told of a cancellation
// that does not go through (04-contract-types §9 `uncancelled`), with until when one can be tried
// (`cancellableUntil`), held against the refusal it foretells.

import { cancelDeletion, write } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  type Any,
  anchorNow,
  BACK,
  cancel,
  carryOut,
  carryOutNow,
  ctx,
  KINDS,
  OPEN,
  type Row,
  remove,
  replaysTheSame,
  requests,
  restart,
  row,
  store,
  useStores,
  wait,
} from "./testing/carried-value.fixture.ts";

const T = 240_000;
useStores();

const word = async (r: Row) => (await r.read()).values.word;

/** "quince", "medlar", "quince" again, then away and `back`: the requests of the first, the second, the one gone back on. */
async function putBack(r: Row, back: keyof typeof BACK) {
  await r.set("quince");
  const first = requests();
  await r.set("medlar");
  const between = requests();
  await r.set("quince");
  const undone = requests() + 1;
  await BACK[back](r);
  return { first, between, undone };
}

describe.each(KINDS)("a table of kind %s", (kind) => {
  it.each(["undo", "undo confirmed", "take previous"] as const)(
    "%s: the deletion of the write gone back on, cancelled between two others",
    async (back) => {
      const r = await row(kind);
      const { first, between, undone } = await putBack(r, back);
      const one = await remove(between);
      const it = await remove(undone);
      const last = await remove(first);
      await cancel(it);
      expect(await word(r)).toBe("quince");
      await replaysTheSame();
      await carryOut(one);
      await carryOut(last);
      expect(await word(r)).toBe("quince");
      await replaysTheSame();
    },
    T,
  );
});

// Found by delete-earlier-results.prop.test.ts, seed 2064830604.
it("an item open on the row, a value put back before too", async () => {
  const r = await row("none");
  await r.set("quince");
  const first = requests();
  await BACK["take previous"](r);
  await r.set("medlar");
  const between = requests();
  await r.set("quince");
  const undone = requests() + 1;
  await OPEN["a conflict"](r);
  await remove(between);
  const it = await remove(undone);
  await remove(first);
  await cancel(it);
  expect(await word(r)).toBe("quince");
  await replaysTheSame();
}, 240_000);

/** The error cancelling `id` ends in; with `broken`, one the transaction meets once all is written. */
async function failure(id: string, broken = false): Promise<Any> {
  const live = store();
  const at = broken
    ? (Object.assign(Object.create(live), {
        read: live.read.bind(live),
        write: (f: (tx: Any) => Promise<unknown>) =>
          live.write(async (tx) => {
            await f(tx);
            throw new RangeError("broken");
          }),
      }) as typeof live)
    : live;
  try {
    await cancelDeletion(at, anchorNow(), ctx() as never, { id, request: { content: "c" } });
  } catch (e) {
    return e;
  }
  throw new Error("cancelled");
}
const dueOf = async (id: string): Promise<string> =>
  (
    await store().read((tx) =>
      tx.query<{ due_at: string }>("SELECT due_at FROM deletions WHERE id = $1", [id]),
    )
  ).rows[0]?.due_at as string;

describe("a cancellation that does not go through", () => {
  it("any error: pending still, when it is erased, the others of the row and until when", async () => {
    const r = await row("none");
    const { first, between, undone } = await putBack(r, "undo");
    const one = await remove(between);
    wait(3600);
    const it = await remove(undone);
    wait(3600);
    const last = await remove(first);
    const e = await failure(it, true);
    expect(e).toBeInstanceOf(RangeError);
    expect(e.uncancelled).toEqual({
      deletion: it,
      expires_at: await dueOf(it),
      cancellable_until: await dueOf(one),
      others: [one, last],
    });
    // Still there, and cancelled when tried again.
    await cancel(it);
    // One of a row alone: nothing to cancel first.
    await cancel(last);
    expect((await failure(one, true)).uncancelled).toEqual({
      deletion: one,
      expires_at: await dueOf(one),
    });
  }, 240_000);

  it("where the row was written since, cancelling another does not help, and none is named", async () => {
    const r = await row("none");
    const { first, between } = await putBack(r, "undo");
    const one = await remove(between);
    await remove(first);
    await r.set("plum");
    const e = await failure(one);
    expect(e.detail.kind).toBe("ops_after_deletion");
    expect(e.uncancelled).toEqual({ deletion: one, expires_at: await dueOf(one) });
  }, 240_000);

  it("a deletion not pending: nothing is told of it", async () => {
    const r = await row("none");
    const { first } = await putBack(r, "undo");
    const one = await remove(first);
    await carryOut(one);
    const e = await failure(one);
    expect(e.code).toBe("item_closed");
    expect(e).not.toHaveProperty("uncancelled");
  }, 240_000);
});

describe.each(KINDS)("until when, against the refusal it foretells, a table of kind %s", (kind) => {
  it("another deletion of the row is due first, clearing what an undo that stays gave back: cancelled before then, refused once it is carried out", async () => {
    for (const carried of [false, true]) {
      await restart();
      const r = await row(kind);
      await r.set("quince");
      const a = requests();
      await BACK.undo(r);
      await r.set("medlar");
      const b = requests();
      const one = await remove(a);
      wait(3600);
      const later = await remove(b);
      const { uncancelled } = await failure(later, true);
      expect(uncancelled.cancellable_until).toBe(await dueOf(one));
      if (!carried) {
        await cancel(later);
        continue;
      }
      // Past the first's due time, and within the second's grace period.
      wait(86_400 - 1800);
      await carryOutNow(one);
      const e = await failure(later);
      expect(e.detail.kind).toBe("executed_deletion_on_row");
      expect(e.uncancelled).toEqual({ deletion: later, expires_at: await dueOf(later) });
    }
  }, 240_000);
});

it("two rows of one request, each value with a source of its own: the deletion of one's limits cancelling the other's neither as foretold nor once carried out", async () => {
  await row("none");
  const said = (text: string) => ({ kind: "user_message", text });
  const sent: Any = await write(
    store(),
    ctx() as never,
    {
      sv: 1,
      evidence: [said("said a. one"), said("said b. two"), said("said c. both")],
      ops: ["one", "two"].map((w, i) => ({
        table: "t",
        intent: "insert",
        set: { title: w, word: w },
        evidence_by_field: { title: [2], word: [i] },
      })),
    } as never,
  );
  expect(sent.ops).toHaveLength(2);
  const one = await remove("a" as never);
  wait(3600);
  const two = await remove("b" as never);
  const { uncancelled } = await failure(two, true);
  const foretold = uncancelled.cancellable_until !== (await dueOf(two));
  wait(86_400 - 1800);
  await carryOutNow(one);
  const refused = await cancel(two).then(
    () => false,
    (e: Any) => e.detail?.kind === "executed_deletion_on_row",
  );
  // One request's head event is read with both rows; no block of the other row's own is cleared.
  expect({ foretold, refused }).toEqual({ foretold: false, refused: false });
}, 240_000);
