// What an earlier deletion or cancellation on the row gave of a value (09-event-format §5.9
// `results/<k>/fields/<f>/<j>`) is cleared with the value's source. The block names the item giving
// the value then, a write-back that took it from another write once the deletion before took away
// what it had carried; judged alone, the later deletion does not touch that item (§3.5 rule 1).

import { describe, expect, it } from "vitest";
import {
  BACK,
  cancel,
  carryOut,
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
