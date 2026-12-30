// Where a value taken lands again when a deletion is replayed (03-data-model/03-deletion.md «Carried
// values»): not on what the taken write only repeated when it was written, as long as a write that
// stands states the line between that and its candidate. What somebody said there later stays, on
// the deletion, once it is carried out, and after it is cancelled. Checked by value. Fictional data.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  amounts,
  cancel,
  carryOut,
  close,
  confirm,
  coveredBetween,
  history,
  open,
  overridden,
  preview,
  type Step,
  sound,
  T,
} from "./testing/taken-stretch.fixture.ts";

beforeAll(open, T);
afterAll(close, T);

const CASES: readonly {
  name: string;
  steps: readonly Step[];
  before: readonly string[];
  /** The words deleted, and the values after. */
  gone: string;
  after: readonly string[];
  /** The stretches the preview says the choice covers only then: whose, from what to what. */
  overridden?: readonly string[];
}[] = [
  {
    // D repeats A before 06-01 and is a candidate from there; E covers a part of what it repeated.
    name: "a source with nothing to do with the line between them is deleted",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "06-01", "12-01"],
      ["D", "A", "1", "02-01", "12-01"],
      ["E", "D", "2", "04-01", "07-01"],
      { take: "D" },
      ["F", "E", "9", "12-10", "12-20"],
    ],
    before: ["01-01: 1", "04-01: 2", "06-01: 1", "12-10: 9", "12-20: 1"],
    gone: "F",
    after: ["01-01: 1", "04-01: 2", "06-01: 1"],
  },
  {
    // E, before the conflict, has no end given: it stopped at B's first day, and the item did not
    // list it. With B gone it runs on, but never spoke of the days chosen.
    name: "a write older than the choice, not listed with it, runs on",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["D", "A", "9", "08-29", "10-03"],
      { take: "D" },
    ],
    before: ["01-01: 1", "07-25: 3", "08-29: 9", "10-03: 1"],
    gone: "B",
    after: ["01-01: 1", "07-25: 3", "08-29: 9", "10-03: 3"],
  },
  {
    name: "the same, the value chosen without an end",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["D", "A", "9", "08-29", "open"],
      { take: "D" },
    ],
    before: ["01-01: 1", "07-25: 3", "08-29: 9"],
    gone: "B",
    after: ["01-01: 1", "07-25: 3", "08-29: 9"],
  },
  {
    // D is a candidate up to 10-03, a day B alone stated, and a repetition after.
    name: "the same, the value chosen a repetition from the deleted end on",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["D", "A", "1", "08-29", "open"],
      { take: "D" },
    ],
    before: ["01-01: 1", "07-25: 3", "08-29: 1"],
    gone: "B",
    after: ["01-01: 1", "07-25: 3", "08-29: 1"],
  },
  {
    // E did speak of 08-01 to 08-29, under C, which was said after it.
    name: "the same, another write over the older one",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["C", "E", "1", "08-01", "08-29"],
      ["D", "A", "1", "08-01", "10-03"],
      { take: "D" },
    ],
    before: ["01-01: 1", "07-25: 3", "08-01: 1"],
    gone: "B",
    after: ["01-01: 1", "07-25: 3", "08-01: 1", "10-03: 3"],
  },
  {
    // B, which A's value was put back over, is gone: E would be all there is on those days.
    name: "a write older than the choice runs on over the value put back",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["D", "A", "9", "08-29", "10-03"],
      { take: "D", previous: true },
    ],
    before: ["01-01: 1", "07-25: 3", "08-29: 1"],
    gone: "B",
    after: ["01-01: 1", "07-25: 3", "08-29: 1", "10-03: 3"],
  },
  {
    // D is a candidate from 06-20 on; what it repeated before that is E's.
    name: "the far end of the taken stretch is deleted",
    steps: [
      ["A", null, "1", "01-01", "11-02"],
      ["X", "A", "1", "08-29"],
      ["Y", "X", "2", "08-04"],
      ["Z", "Y", "3", "06-20"],
      ["D", "A", "1", "01-11", "09-23"],
      ["E", "Z", "3", "02-10", "08-24", "other"],
      { take: "D" },
    ],
    before: ["01-01: 1", "02-10: 3", "06-20: 1", "11-02: null"],
    gone: "X",
    // Y, said from 08-04 with no end given, stopped where X started: it runs on now, and is there
    // again from where the value taken ends, up to 11-02, where A ends and nothing is left.
    after: ["01-01: 1", "02-10: 3", "06-20: 1", "09-23: 2", "11-02: null"],
  },
  {
    // C stands and says 09-08. Without B no value changes there, so E, given with no end, runs on
    // over C's days: nobody ever said 4 on them, and the person who took D saw 1.
    name: "a write that only the deletion makes run on does not take a day from the choice",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "01-11"],
      ["C", "B", "1", "09-08", "10-23"],
      ["D", "A", "1", "01-05", "open"],
      ["E", "D", "4", "07-05", null, "other"],
      { take: "D" },
    ],
    before: ["01-01: 1"],
    gone: "B",
    after: ["01-01: 1"],
  },
  {
    // R, by someone else, took the value away. B alone says 07-10, where what D repeated ends:
    // without B the choice runs on over what R said, and the value comes back there.
    name: "a choice that fills days somebody revoked is listed, with no value before",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "3", "07-10", "07-30"],
      ["D", "A", "1", "05-01", "08-14"],
      ["R", "B", null, "04-26", "07-30", "other"],
      { take: "D" },
    ],
    before: ["01-01: 1", "04-26: null", "07-10: 1"],
    gone: "B",
    after: ["01-01: 1", "04-26: null", "05-01: 1"],
    overridden: ["R amount 05-01..07-10: null -> 1 (take_candidate)"],
  },
  {
    // B alone said 06-01, where what D repeated ends and its candidate begins. With B deleted
    // nobody does, and D's value lands on all of it, over what E said there after D: E met the
    // conflict from 06-01, and the choice was made against it.
    name: "the only write that states the line between them is deleted: each stretch it covers is listed",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "06-01", "12-01"],
      ["D", "A", "1", "02-01", "12-01"],
      ["E", "D", "2", "04-01", "07-01"],
      { take: "D" },
    ],
    before: ["01-01: 1", "04-01: 2", "06-01: 1"],
    gone: "B",
    after: ["01-01: 1"],
    overridden: ["E amount 04-01..06-01: 2 -> 1 (take_candidate)"],
  },
];

it(
  "a deletion that put a candidate in effect can be cancelled, whatever order its sources come in",
  async () => {
    // F, said without having seen the choice, is a candidate; it stops where the value taken does,
    // a day both B and the choice state. Without B it takes effect, and is a candidate again after.
    await history([
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "01-06", "01-11"],
      ["D", "A", "1", "01-06", "01-11"],
      { take: "D" },
      ["F", "D", "5", "01-06"],
    ]);
    const givers = await amounts(true);
    const id = await confirm("B");
    expect(await amounts()).toEqual(["01-01: 1", "01-06: 5", "01-11: 1"]);
    await cancel(id);
    expect(await amounts(true)).toEqual(givers);
    expect(await sound()).toEqual([]);
  },
  T,
);

it(
  "the first write deleted leaves no value beside the one taken, and no choice covers one there",
  async () => {
    // F, said without having seen the choice, is a candidate and changes no day.
    await history([
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "01-06", "01-11"],
      ["C", "B", "2", "01-06", "01-11"],
      ["D", "A", "3", "01-06", "01-11"],
      ["E", "C", "2", "01-06", "01-11", "other"],
      { take: "D" },
      ["F", "E", "1", "01-06", "01-11"],
    ]);
    const before = await amounts(true);
    expect(await overridden("A")).toEqual([]);
    await confirm("A");
    const after = await amounts(true);
    expect(await amounts()).toEqual(["01-06: 3", "01-11: null"]);
    expect(await coveredBetween(before, after, "A")).toEqual([]);
  },
  T,
);

it(
  "where nobody states any more the day an older write stopped at, the choice runs on over it, listed",
  async () => {
    // E spoke of 07-25 to 08-29 only, and 08-29 is B's and C's day.
    await history([
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "08-29", "10-03"],
      ["E", "B", "3", "07-25"],
      ["C", "E", "1", "08-01", "08-29"],
      ["D", "A", "1", "08-01", "10-03"],
      { take: "D" },
    ]);
    const start = await amounts(true);
    const after = ["01-01: 1", "07-25: 3", "08-01: 1", "10-03: 3"];
    for (const order of [
      ["B", "C"],
      ["C", "B"],
    ] as const) {
      const ids: string[] = [];
      for (const words of order) {
        const before = await amounts(true);
        const says = await overridden(words);
        ids.push(await confirm(words));
        expect(says).toEqual(await coveredBetween(before, await amounts(true), words));
      }
      expect(await amounts()).toEqual(after);
      expect(await sound()).toEqual([]);
      for (const id of ids) await cancel(id);
      expect(await amounts(true)).toEqual(start);
      expect(await sound()).toEqual([]);
    }
    const both = [await confirm("B"), await confirm("C")];
    for (const id of both) await carryOut(id);
    expect(await amounts()).toEqual(after);
    expect(await sound()).toEqual([]);
  },
  T,
);

it(
  "after a deletion on the row was carried out, another one is refused",
  async () => {
    // Carried out, B's deletion clears what D's record says of the line between what it repeated and
    // its candidate: where a further deletion should stop the value taken can no longer be told
    // (decision record protection-unit-after-execution.md §4, item 8). Whoever lifts this refusal
    // has to close that gap with it.
    await history([
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "06-01", "12-01"],
      ["D", "A", "1", "02-01", "12-01"],
      ["E", "D", "2", "04-01", "07-01"],
      { take: "D" },
      ["F", "E", "9", "12-10", "12-20"],
    ]);
    await carryOut(await confirm("B"));
    const left = await amounts(true);
    for (const words of ["F", "E", "A"])
      await expect(preview(words)).rejects.toMatchObject({
        code: "internal",
        detail: { reason: "not_implemented", kind: "executed_deletion_on_row" },
      });
    expect(await amounts(true)).toEqual(left);
  },
  T,
);

describe("a value taken stays out of what the taken write only repeated", () => {
  it.each(CASES)(
    "$name",
    async ({ steps, before, gone, after, overridden: says = [] }) => {
      await history(steps);
      expect(await amounts()).toEqual(before);
      const givers = await amounts(true);
      expect(await overridden(gone)).toEqual(says);
      const id = await confirm(gone);
      expect(await amounts()).toEqual(after);
      expect(await sound()).toEqual([]);
      await cancel(id);
      expect(await amounts(true)).toEqual(givers);
      expect(await sound()).toEqual([]);
      await carryOut(await confirm(gone));
      expect(await amounts()).toEqual(after);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

it(
  "a history whose only open item waits for a person has no conflict to take from",
  async () => {
    // taken-stretch.prop.test.ts, seed -846481549: E, by another, is what waits; D repeats C.
    expect(
      await history([
        ["A", null, "1", "01-01"],
        ["B", "A", "2", "01-06", "01-11"],
        ["C", "B", "3", "01-06", "01-11"],
        ["D", "A", "3", "01-06", "01-11"],
        ["E", "C", "2", "01-06", "01-16", "other"],
        { take: "D" },
      ]),
    ).toBe(false);
  },
  T,
);
