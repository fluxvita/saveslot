// After several deletions on a row, one after another and some of them cancelled, no block of the
// log holds a word whose source is gone and no read gives one, on random histories of writes that
// carry a value over (delete-earlier-results.test.ts has the shapes fixed): 09-event-format §3.5
// rule 1 on the blocks the earlier deletions and cancellations gave.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it } from "vitest";
import {
  BACK,
  cancel,
  carryOut,
  FIRST,
  holding,
  KINDS,
  OPEN,
  readsGiving,
  remove,
  replaysTheSame,
  requests,
  restart,
  row,
  useStores,
  wordsOf,
} from "./testing/carried-value.fixture.ts";

fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });
const RUNS = propRuns(40);
const SEED = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));

useStores();

const names = <T extends object>(x: T) => fc.constantFrom(...(Object.keys(x) as (keyof T)[]));
const sample = fc.record({
  kind: fc.constantFrom(...KINDS),
  first: names(FIRST),
  steps: fc.array(
    fc.oneof(
      { weight: 4, arbitrary: names(BACK) },
      { weight: 3, arbitrary: fc.constant("set" as const) },
      // A word given before: a write-back can take the same value from another write.
      { weight: 1, arbitrary: fc.constant("again" as const) },
    ),
    { minLength: 2, maxLength: 6 },
  ),
  open: fc.option(names(OPEN), { nil: undefined, freq: 2 }),
  deletions: fc.array(fc.record({ cancels: fc.integer({ min: 0, max: 3 }), pick: fc.nat() }), {
    minLength: 2,
    maxLength: 5,
  }),
});

it("leaves no word whose source is deleted by any of them", async () => {
  const seen = { checked: 0, two: 0, cancelled: 0, refused: 0 };
  await fc.assert(
    fc.asyncProperty(sample, async (x) => {
      await restart();
      const r = await row(x.kind);
      await FIRST[x.first](r);
      for (const [i, step] of x.steps.entries())
        await (step === "set"
          ? r.set(`plain${i}x`)
          : step === "again"
            ? r.set("quince")
            : BACK[step](r));
      if (x.open !== undefined) await OPEN[x.open](r);
      const said = [...Array(requests())].map((_, i) => i + 1).filter((i) => r.words.has(i));
      const pending = new Map<string, number>();
      /** The words every request giving them is deleted of. */
      const gone = () => {
        const deleted = new Set(pending.values());
        const kept = new Set(said.filter((i) => !deleted.has(i)).flatMap((i) => wordsOf(r, i)));
        return [...new Set([...deleted].flatMap((i) => wordsOf(r, i)))].filter((w) => !kept.has(w));
      };
      for (const { cancels, pick } of x.deletions) {
        if (cancels === 0 && pending.size > 0) {
          const id = [...pending.keys()][pick % pending.size] as string;
          try {
            await cancel(id);
          } catch (e) {
            // A cancellation refused while a later deletion is pending: it stays as it is.
            if ((e as { detail?: object }).detail === undefined) throw e;
            seen.refused++;
            continue;
          }
          pending.delete(id);
          seen.cancelled++;
        } else {
          const left = said.filter((i) => ![...pending.values()].includes(i));
          if (left.length === 0) break;
          const from = left[pick % left.length] as number;
          try {
            pending.set(await remove(from), from);
          } catch (e) {
            // A shape this version refuses to delete: nothing is deleted.
            const reason = (e as { detail?: { reason?: string } }).detail?.reason;
            if (reason !== "not_implemented") throw e;
            seen.refused++;
            continue;
          }
        }
        for (const word of gone()) expect(await readsGiving(r.on, word)).toEqual([]);
      }
      await replaysTheSame();
      const words = gone();
      for (const id of pending.keys()) await carryOut(id);
      for (const word of words) {
        expect(await holding(word)).toEqual([]);
        expect(await readsGiving(r.on, word)).toEqual([]);
      }
      await replaysTheSame();
      if (words.length > 0) seen.checked++;
      if (pending.size > 1) seen.two++;
    }),
    { numRuns: RUNS, seed: SEED },
  );
  // The generator still reaches what the file is for.
  expect(seen.checked).toBeGreaterThan(RUNS / 3);
  expect(seen.two).toBeGreaterThan(RUNS / 4);
}, 600_000);
