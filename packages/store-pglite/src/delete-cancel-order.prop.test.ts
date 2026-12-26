// What is said of the order of cancelling several deletions, against its definition (03-deletion
// «Cancelling a deletion and the grace period»). The fixed cases: delete-cancel-order.test.ts.

import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  close,
  entity,
  first,
  forget,
  open as openStore,
  refused,
  setup,
  T,
} from "./testing/cancel-order.fixture.ts";

beforeAll(openStore, T);
afterAll(close, T);

it(
  "what is said is what the definition gives, over random deletions of two rows and orders of cancelling",
  async () => {
    const TEXTS = ["amount of 1", "place of 1", "amount of 2", "amount of 3", "place of 3"];
    const texts = [...TEXTS, "dates of 3"].flatMap((t) => [t, `${t} there`]);
    let before = 0;
    let after = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(texts, { minLength: 6 }),
        fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 5, maxLength: 5 }),
        fc.shuffledSubarray([0, 1, 2, 3, 4], { minLength: 5 }),
        async (order, sizes, cancels) => {
          await setup(false);
          await entity();
          await entity(" there");
          const all: { id: string; due: string; on: Set<string> }[] = [];
          let at = 0;
          for (const size of sizes) {
            const some = order.slice(at, at + size);
            at += size;
            if (some.length === 0) break;
            const on = new Set(some.map((t) => (t.endsWith(" there") ? "there" : "here")));
            all.push({ ...(await forget(...some)), on });
          }
          let open = [...all];
          const listed = (xs: typeof all) =>
            xs.length === 0
              ? undefined
              : [...xs].reverse().map((x) => ({ deletion: x.id, expires_at: x.due }));
          // The definition by passes over all of them: whatever `near` one already in is in.
          const grown = (
            from: typeof all,
            near: (x: (typeof all)[0], y: (typeof all)[0]) => boolean,
          ) => {
            let now = from;
            for (;;) {
              const next = open.filter((y) => now.includes(y) || now.some((x) => near(x, y)));
              if (next.length === now.length) return next;
              now = next;
            }
          };
          const share = (x: (typeof all)[0], y: (typeof all)[0], least: number) =>
            [...x.on].some((r) => y.on.has(r) && open.filter((z) => z.on.has(r)).length >= least);
          const before3 = (x: (typeof all)[0], y: (typeof all)[0]) =>
            all.indexOf(y) > all.indexOf(x) && share(x, y, 3);
          for (const k of cancels) {
            for (const d of open) {
              const said = grown(
                open.filter((x) => before3(d, x)),
                before3,
              );
              if (said.length > 0) before++;
              expect(await first(d.id)).toEqual(listed(said));
            }
            const d = all[k];
            if (d === undefined) continue;
            const r = await refused(d.id);
            if (r.kind !== undefined) continue;
            open = open.filter((x) => x !== d);
            const rows = [...d.on].filter((row) => {
              const left = open.filter((x) => x.on.has(row));
              return left.length >= 2 && left.some((x) => all.indexOf(x) > k);
            });
            const said = grown(
              open.filter((x) => rows.some((row) => x.on.has(row))),
              (x, y) => share(x, y, 1),
            );
            if (said.length > 0) after++;
            expect(r.still).toEqual(listed(said));
          }
        },
      ),
      { numRuns: 30 },
    );
    expect(before).toBeGreaterThan(10);
    expect(after).toBeGreaterThan(3);
  },
  T * 2,
);
