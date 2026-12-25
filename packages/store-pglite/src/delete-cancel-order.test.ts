// The order of cancelling several deletions of one row, as it is said (03-deletion «Cancelling a
// deletion and the grace period»): `cancel_first` in a pending deletion's details, `still_pending`
// in the receipt of a cancellation that left a later one. Three deletions of one conflict's
// candidates, cancelled in each of the six orders; two rows; two deletions only. Fictional data.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  type Any,
  cancel,
  close,
  DAY,
  entity,
  first,
  forget,
  open,
  plain,
  refused,
  setup,
  T,
} from "./testing/cancel-order.fixture.ts";

beforeAll(open, T);
afterAll(close, T);

describe.each([false, true])("three deletions of one row, a field group: %s", (together) => {
  let ds: Record<"A" | "B" | "C", { id: string; due: string }>;
  const said = (...names: ("A" | "B" | "C")[]) =>
    names.map((x) => ({ deletion: ds[x].id, expires_at: ds[x].due }));
  beforeEach(async () => {
    await setup(together);
    await entity();
    ds = {
      A: await forget("amount of 2", "dates of 3"),
      B: await forget("amount of 3", "place of 3"),
      C: await forget("amount of 1"),
    };
  }, T);

  it(
    "each one's details list those confirmed after it, the last first",
    async () => {
      expect(await first(ds.A.id)).toEqual(said("C", "B"));
      expect(await first(ds.B.id)).toEqual(said("C"));
      expect(await first(ds.C.id)).toBeUndefined();
      // Past the grace period nothing can be cancelled any more.
      expect(await first(ds.A.id, 2 * DAY)).toBeUndefined();
    },
    T,
  );

  // The orders of the walk, each with what was said and what then went through.
  it.each([
    ["ABC", ["CB", "refused", "refused"]],
    ["ACB", ["CB", "refused", "refused"]],
    ["BAC", ["CA", "refused", "none"]],
    ["BCA", ["CA", "none", "none"]],
    ["CAB", ["none", "refused", "none"]],
    ["CBA", ["none", "none", "none"]],
  ] as const)(
    "cancelled in the order %s",
    async (order, expected) => {
      const got: string[] = [];
      for (const x of order) {
        const d = ds[x as "A"];
        const r = await refused(d.id);
        got.push(
          r.kind !== undefined
            ? "refused"
            : r.still === undefined
              ? "none"
              : r.still
                  .map((y: Any) => Object.entries(ds).find(([, v]) => v.id === y.deletion)?.[0])
                  .join(""),
        );
        if (r.still !== undefined)
          for (const y of r.still)
            expect(Object.values(ds)).toContainEqual({ id: y.deletion, due: y.expires_at });
      }
      expect(got).toEqual(expected);
    },
    T,
  );

  it(
    "with two left, their details say nothing: the known limit (07-scope-v1 «Cancellations in this version»)",
    async () => {
      await cancel(ds.A.id);
      expect([await first(ds.B.id), await first(ds.C.id)]).toEqual([undefined, undefined]);
    },
    T,
  );

  it(
    "a receipt given again says what is left then",
    async () => {
      expect((await cancel(ds.B.id, "k1")).still_pending).toEqual(said("C", "A"));
      expect((await cancel(ds.B.id, "k1")).still_pending).toEqual(said("C", "A"));
      await cancel(ds.C.id);
      expect((await cancel(ds.B.id, "k1")).still_pending).toBeUndefined();
    },
    T,
  );
});

describe("judged row by row", () => {
  beforeEach(() => setup(false), T);

  it(
    "two deletions on a row: nothing is said, before or after",
    async () => {
      await plain();
      const a = await forget("the amount");
      const b = await forget("the place");
      expect([await first(a.id), await first(b.id)]).toEqual([undefined, undefined]);
      expect(await refused(a.id)).toEqual({ still: undefined });
    },
    T,
  );

  it(
    "three deletions, two on each of two rows: nothing is said",
    async () => {
      await plain();
      await plain(" there");
      const a = await forget("the amount");
      const b = await forget("the place", "the amount there");
      const c = await forget("the place there");
      for (const d of [a, b, c]) expect(await first(d.id)).toBeUndefined();
      expect(await refused(a.id)).toEqual({ still: undefined });
    },
    T,
  );

  it(
    "later ones on two rows are listed once, and one on another row only is not",
    async () => {
      await entity();
      await entity(" there");
      const a = await forget("amount of 2", "amount of 2 there");
      const b = await forget("amount of 1", "amount of 1 there");
      const c = await forget("place of 3", "place of 3 there");
      await entity(" elsewhere");
      await forget("amount of 2 elsewhere");
      expect(await first(a.id)).toEqual([c, b].map((x) => ({ deletion: x.id, expires_at: x.due })));
    },
    T,
  );
});
