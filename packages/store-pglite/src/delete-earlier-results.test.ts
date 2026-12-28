// What an earlier deletion or cancellation on the row gave of a value (09-event-format §5.9
// `results/<k>/fields/<f>/<j>`) is cleared with the value's source. The block names the item giving
// the value then, a write-back that took it from another write once the deletion before took away
// what it had carried; judged alone, the later deletion does not touch that item (§3.5 rule 1).

import { describe, expect, it } from "vitest";
import {
  BACK,
  cancel,
  carryOut,
  FIRST,
  holding,
  KINDS,
  OPEN,
  type Row,
  readsGiving,
  remove,
  replaysTheSame,
  requests,
  row,
  useStores,
} from "./testing/carried-value.fixture.ts";

const T = 180_000;
useStores();

/** "quince", "medlar" in its place, then away from it and back `times`; the two sources. */
async function twoWords(r: Row, times: number): Promise<[quince: number, medlar: number]> {
  await r.set("quince");
  await r.set("medlar");
  const at = requests();
  for (let i = 0; i < times; i++) await BACK.undo(r);
  return [at - 1, at];
}
const word = async (r: Row) => (await r.read()).values.word;

describe.each(KINDS)("a table of kind %s", (kind) => {
  describe.each([1, 2])("%i undo(s)", (times) => {
    it.each(["nothing", ...Object.keys(OPEN)] as ("nothing" | keyof typeof OPEN)[])(
      "the write-back takes a value, then loses it, %s open on the row",
      async (open) => {
        const r = await row(kind);
        const [quince, medlar] = await twoWords(r, times);
        if (open !== "nothing") await OPEN[open](r);
        const first = await remove(medlar);
        expect(await word(r)).toBe("quince");
        expect((await holding("quince")).map((x) => x.at)).toContain(
          `deletion.confirmed results/0/fields/${kind === "event" ? "f3" : "f2"}/0`,
        );
        const second = await remove(quince);
        expect(await readsGiving(r.on, "quince")).toEqual([]);
        await replaysTheSame();
        await carryOut(first);
        await carryOut(second);
        for (const x of ["quince", "medlar"]) {
          expect(await holding(x)).toEqual([]);
          expect(await readsGiving(r.on, x)).toEqual([]);
        }
        await replaysTheSame();
      },
      T,
    );

    it(
      "the same given by a cancellation",
      async () => {
        const r = await row(kind);
        const [quince, medlar] = await twoWords(r, times);
        const undo = await remove(requests() - 1, requests());
        const mid = await remove(medlar);
        await cancel(undo);
        expect(await word(r)).toBe("quince");
        const last = await remove(quince);
        expect(await readsGiving(r.on, "quince")).toEqual([]);
        await carryOut(mid);
        await carryOut(last);
        for (const x of ["quince", "medlar"]) expect(await holding(x)).toEqual([]);
        await replaysTheSame();
      },
      T,
    );
  });

  it(
    "the later deletion cancelled: the value is given again",
    async () => {
      const r = await row(kind);
      const [quince, medlar] = await twoWords(r, 1);
      const first = await remove(medlar);
      const before = await holding("quince");
      await cancel(await remove(quince));
      expect(await word(r)).toBe("quince");
      expect(await holding("quince")).toEqual(expect.arrayContaining(before));
      await replaysTheSame();
      await carryOut(first);
      expect(await word(r)).toBe("quince");
      expect(await holding("medlar")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

// An entry of an item names the item giving its value, not where that had it from; the write of the
// value is named only where it gives an end too, not on a stretch narrower than it (09 §3.5).
describe("a state table, an item open on a stretch narrower than the value under it", () => {
  const NARROW = { valid_from: "2026-03-01", valid_to: "2026-05-01" };
  /** "quince", then "medlar" over it, then another value on NARROW undone, and an item open there. */
  async function narrow(open: "a conflict" | "an undo awaiting") {
    const r = await row("state");
    await r.set("quince");
    const quince = requests();
    await r.set("medlar");
    const medlar = requests();
    const back = async (word: string) => {
      const x = await r.set(word, NARROW);
      const undone = await r.step({ revert: { undo: x.seq } });
      if (undone.pending?.[0] !== undefined) await r.settle(undone, "confirm");
      return undone;
    };
    await back("plainx");
    if (open === "a conflict") {
      const seen = r.ver();
      await back("midx");
      await r.set("latex", { ...NARROW, ver: seen, acknowledge: [] });
    } else {
      const x = await back("otherx");
      await r.step({ revert: { undo: x.seq } }, r.agent);
    }
    return { r, quince, medlar };
  }
  const SECOND = { "a conflict": "previous/0", "an undo awaiting": "impact/0" };
  for (const open of ["a conflict", "an undo awaiting"] as const)
    it.each(["pending", "cancelled"])(
      `${open}, the earlier deletion %s`,
      async (state) => {
        const { r, quince, medlar } = await narrow(open);
        const first = await remove(medlar);
        const held = (await holding("quince")).map((x) => x.at);
        for (const path of ["current/0", SECOND[open]])
          expect(held).toContain(`item.refreshed ${path}`);
        if (state === "cancelled") await cancel(first);
        const second = await remove(quince);
        expect(await readsGiving(r.on, "quince")).toEqual([]);
        await replaysTheSame();
        if (state === "pending") await carryOut(first);
        await carryOut(second);
        expect(await holding("quince")).toEqual([]);
        await replaysTheSame();
      },
      T,
    );
});

// 09-event-format «item.refreshed» `entries_restored`: the entries of the item it puts back are on
// the list of a deletion still pending; the item gives them again.
it.each(KINDS)(
  "a table of kind %s: a cancellation puts an item back whose entries a later deletion, still pending, lists",
  async (kind) => {
    const r = await row(kind);
    const [quince, medlar] = await twoWords(r, 1);
    await OPEN["a conflict"](r);
    const candidate = requests();
    const first = await remove(medlar);
    const closing = await remove(candidate);
    const last = await remove(quince);
    await cancel(closing);
    await replaysTheSame();
    await cancel(last);
    expect(await word(r)).toBe("quince");
    await cancel(first);
    expect(await word(r)).toBe("medlar");
    await replaysTheSame();
  },
  T,
);

// The cancellation gives the open item's entries again and names no row in its own event: nothing on
// the row changes with the candidate. What it gave of a value goes with the value's source.
describe.each(KINDS)("a table of kind %s, entries a cancellation alone gave", (kind) => {
  it.each(["carried out", "cancelled"])(
    "the deletion they were given under is %s",
    async (then) => {
      const r = await row(kind);
      const [quince, medlar] = await twoWords(r, 1);
      const seen = r.ver();
      await BACK.undo(r);
      await r.set("stalex", { ver: seen, acknowledge: [] });
      await r.set("latex", { ver: seen, acknowledge: [] });
      const candidate = await remove(requests());
      const first = await remove(medlar);
      await cancel(candidate);
      const last = (await holding("quince")).map((x) => x.at);
      expect(last).toContain("item.refreshed current/0");
      const second = await remove(quince);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
      if (then === "cancelled") await cancel(first);
      else await carryOut(first);
      await carryOut(second);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

// Found by delete-earlier-results.prop.test.ts, seed 1352712919: the cancellation puts the item back
// while a deletion lists its entries, and gives them again under that deletion, which takes the row
// back to "quince". What it gave goes with the source of "quince".
describe.each(KINDS)("a table of kind %s, an item put back under another deletion", (kind) => {
  it.each(["cancelled", "carried out"])(
    "the other deletion is %s",
    async (then) => {
      const r = await row(kind);
      const quince = await FIRST["a candidate adopted"](r);
      await r.set("medlar");
      const medlar = requests();
      await BACK.undo(r);
      await OPEN["a conflict"](r);
      const closing = await remove(requests());
      const other = await remove(medlar);
      await cancel(closing);
      expect((await holding("quince")).map((x) => x.at)).toContain("item.refreshed current/0");
      const last = await remove(quince);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
      if (then === "cancelled") await cancel(other);
      else await carryOut(other);
      await carryOut(last);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});
