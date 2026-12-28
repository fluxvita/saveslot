// A deleted value carried over more than once (09-event-format §3.5 rule 1): a write that takes a
// value back carries it from the item giving it, which may be such a write itself. Once the source
// of the value is deleted, no block of the log holds it and no read gives it, however many times
// it was carried and by whatever kind of write; the log replays to the same tables. Fictional data.

import { describe, expect, it } from "vitest";
import {
  BACK,
  cancel,
  carryOut,
  FIRST,
  holding,
  KINDS,
  readsGiving,
  remove,
  replaysTheSame,
  row,
  useStores,
} from "./testing/carried-value.fixture.ts";

const T = 180_000;
useStores();

const names = <X extends object>(x: X) => Object.keys(x) as (keyof X)[];
const cases = KINDS.flatMap((kind) =>
  names(FIRST).flatMap((first) =>
    names(BACK).flatMap((one) => names(BACK).map((two) => [kind, first, one, two] as const)),
  ),
);

describe("a value carried twice, its source deleted", () => {
  it.each(cases)(
    "%s: %s, %s, %s",
    async (kind, first, one, two) => {
      const r = await row(kind);
      const from = await FIRST[first](r);
      await BACK[one](r);
      await BACK[two](r);
      expect((await r.read()).values.word).toBe("quince");
      const id = await remove(from);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
      await carryOut(id);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it.each(KINDS)(
    "%s: after another deletion was cancelled",
    async (kind) => {
      const r = await row(kind);
      const from = await FIRST.written(r);
      await BACK.undo(r);
      await BACK.undo(r);
      const other = await remove(from + 1);
      await cancel(other);
      const id = await remove(from);
      await carryOut(id);
      expect(await holding("quince")).toEqual([]);
      expect(await readsGiving(r.on, "quince")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});
