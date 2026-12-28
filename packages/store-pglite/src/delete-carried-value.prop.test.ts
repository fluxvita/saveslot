// After a deletion is carried out no block of the log holds a word its source gave, and no read
// gives one, on random histories of writes that carry a value over (delete-carried-value.test.ts
// has each pair of them fixed). One deletion each: what two leave in an earlier deletion's own
// `results` is another matter.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it } from "vitest";
import {
  BACK,
  carryOut,
  FIRST,
  holding,
  KINDS,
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

const sample = fc.record({
  kind: fc.constantFrom(...KINDS),
  first: fc.constantFrom(...(Object.keys(FIRST) as (keyof typeof FIRST)[])),
  steps: fc.array(
    fc.oneof(
      { weight: 5, arbitrary: fc.constantFrom(...(Object.keys(BACK) as (keyof typeof BACK)[])) },
      { weight: 1, arbitrary: fc.constant("set" as const) },
    ),
    { minLength: 1, maxLength: 5 },
  ),
  gone: fc.nat(),
});

it("leaves no word whose source is deleted", async () => {
  let checked = 0;
  await fc.assert(
    fc.asyncProperty(sample, async (x) => {
      await restart();
      const r = await row(x.kind);
      await FIRST[x.first](r);
      for (const [i, step] of x.steps.entries())
        await (step === "set" ? r.set(`plain${i}x`) : BACK[step](r));
      const said = [...Array(requests())].map((_, i) => i + 1).filter((i) => r.words.has(i));
      const from = said[x.gone % said.length] as number;
      let id: string;
      try {
        id = await remove(from);
      } catch (e) {
        // A shape this version refuses to delete: nothing is deleted, nothing to look for.
        if ((e as { detail?: { reason?: string } }).detail?.reason === "not_implemented") return;
        throw e;
      }
      for (const word of wordsOf(r, from)) expect(await readsGiving(r.on, word)).toEqual([]);
      await carryOut(id);
      for (const word of wordsOf(r, from)) {
        expect(await holding(word)).toEqual([]);
        expect(await readsGiving(r.on, word)).toEqual([]);
      }
      await replaysTheSame();
      checked++;
    }),
    { numRuns: RUNS, seed: SEED },
  );
  expect(checked).toBeGreaterThan(RUNS / 2);
}, 600_000);
