// A deletion cancelled after another one of the same row was carried out (03-deletion «Cancelling a
// deletion and the grace period»): as if it had been cancelled first, or refused with nothing
// written where carrying the other out cleared what the cancellation reads. A is carried out, B
// cancelled. Each case says which block A has to clear for it to test anything. Fictional content.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  besideExecuted,
  type Case,
  marksMissing,
  type Step,
} from "./testing/beside-executed.fixture.ts";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

let h: Awaited<ReturnType<typeof besideExecuted>>;
beforeAll(async () => {
  h = await besideExecuted();
});
afterAll(() => h?.close());

const C: Step = { w: "c", from: "2026-10-01" };
const A = { w: "a", from: "2026-10-20", to: "2026-12-10" } as const;
const D = { w: "d", from: "2026-11-05", to: "2026-11-20" } as const;
/** Deletes `a` by A and `b` by B, A confirmed and due first. */
const of = (a: readonly string[], b: readonly string[]) => ({ A: a, B: b });

/** Every block of `cleared` A is to clear for the case to test what it says. */
const clears = (cleared: readonly string[] | undefined, block: RegExp | undefined) => {
  if (block !== undefined) expect(cleared?.filter((x) => block.test(x))).not.toEqual([]);
};

/** A block of the write said as `word`: its content, its interval, or it as a candidate. */
const content = (word: string) => new RegExp(`^${word} write\\.base (?:fields|sources)/`);
const span = (word: string) => new RegExp(`^${word} write\\.base span/`);
const candidate = (word: string) => new RegExp(`^${word} item\\.\\w+ candidates/`);

describe("refused: A cleared what the cancellation reads", () => {
  const before = [C, { w: "a", from: "2026-10-15", to: "2026-11-20" }] as const;
  /** A begins on 11-20; x, which had read only that, is in conflict with d. */
  const stops = [
    C,
    { w: "a", from: "2026-11-20" },
    { w: "d", from: "2026-10-20", to: "2026-11-01" },
    { w: "x", from: "2026-10-15", seen: "a" },
  ] as const;
  /** A conflict away from A, decided on by taking the candidate; `e` stops where A begins. */
  const elsewhere = (e: Step): Step[] => [
    C,
    { w: "a", from: "2026-11-20" },
    e,
    { w: "d", from: "2026-10-10", to: "2026-10-20" },
    { w: "x", from: "2026-10-12", to: "2026-10-18", seen: "c" },
    { decide: "take_candidate", as: "r" },
  ];
  /** `w` gives the value of `c` again over `d`, and waits; then it is confirmed, `m` written between. */
  const waited = [
    { w: "c", from: "2026-10-01" },
    { w: "d", from: "2026-10-20" },
    { w: "a", from: "2026-11-20" },
    { w: "w", set: { amount: "c" }, from: "2026-10-20" },
    { w: "m", from: "2026-10-25", to: "2026-11-05", task: "other" },
    { settle: "confirm", as: "k" },
  ] as const;
  const cases: readonly (readonly [string, RegExp, Case])[] = [
    [
      "an undo gave back a value of A",
      content("u"),
      {
        table: "line",
        steps: [{ w: "a" }, { w: "b" }, { undo: "b", as: "u" }],
        deletions: of(["a"], ["b"]),
      },
    ],
    [
      "the candidate of A was taken, in a conflict",
      content("r"),
      {
        steps: [C, D, { ...A, seen: "c" }, { decide: "take_candidate", as: "r" }],
        deletions: of(["a"], ["d"]),
      },
    ],
    [
      "the value before the conflict was A's, and was returned to",
      content("r"),
      {
        steps: [
          ...before,
          { w: "d", from: "2026-11-01", to: "2026-11-15" },
          { w: "x", intent: "correct", seen: "a" },
          { decide: "take_previous", as: "r" },
        ],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "a candidate that is not A's was taken, and stops where A begins",
      content("r"),
      {
        steps: [...stops, { decide: "take_candidate", as: "r" }],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "a candidate that stays was turned down, in conflict with what A gave",
      candidate("x"),
      {
        steps: [
          C,
          A,
          D,
          { w: "x", from: "2026-10-20", seen: "a" },
          { decide: "keep_effective", as: "r" },
        ],
        deletions: of(["a", "d"], ["x"]),
      },
    ],
    [
      "the same, returned to the value before",
      candidate("x"),
      {
        steps: [...stops, { decide: "take_previous", as: "r" }],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "the same, no one deciding: a later write settled it",
      candidate("x"),
      {
        steps: [...stops, { w: "l", from: "2026-10-05" }],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "an interval that stops where A begins, a candidate taken elsewhere on the row",
      span("e"),
      {
        steps: elsewhere({ w: "e", from: "2026-11-05" }),
        deletions: of(["a"], ["d"]),
      },
    ],
    [
      "a revoke that stops where A begins, a candidate taken elsewhere on the row",
      /^e write\.base span\/existence/,
      {
        steps: elsewhere({ w: "e", intent: "revoke", from: "2026-11-05", to: "next_change" }),
        deletions: of(["a"], ["d"]),
      },
    ],
    [
      "values cut apart by A, returned to after a conflict",
      span("r"),
      {
        steps: [
          ...before,
          { w: "x", from: "2026-10-10", to: "2026-12-01", seen: "c" },
          { decide: "take_previous", as: "r" },
        ],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "two carried out, one of them in the way",
      content("u"),
      {
        table: "line",
        steps: [{ w: "e" }, { w: "a" }, { w: "b" }, { undo: "b", as: "u" }],
        deletions: { E: ["e"], A: ["a"], B: ["b"] },
      },
    ],
    ...(
      [
        ["the write confirmed", ["w"], ["a", "c"]],
        ["the write confirmed and another", ["w", "d"], ["a", "c"]],
        ["the write confirmed, A more than what it gave again", ["w"], ["a", "c", "d"]],
        ["the write between", ["m"], ["a", "c"]],
        ["the write between and the one confirmed", ["w", "m"], ["a", "c"]],
        ["the one written over", ["d"], ["a", "c"]],
        ["the write confirmed, only where it stops deleted by A", ["w"], ["a"]],
      ] as const
    ).map(
      ([what, b, a]) =>
        [
          `a confirmed write gave a value of A again, B deletes ${what}`,
          content("k"),
          { steps: waited, deletions: of(a, b) },
        ] as const,
    ),
    ...(["b", "n"] as const).map(
      (b) =>
        [
          `a confirmed write gave a value of A again, B deletes ${b === "b" ? "a day long before" : "another field"}`,
          content("k"),
          {
            steps: [
              ...waited,
              { w: "b", from: "2026-08-01", to: "2026-08-10" },
              { w: "n", set: { note: "n" }, from: "2026-12-10" },
            ],
            deletions: of(["a", "c"], [b]),
          },
        ] as const,
    ),
    [
      "an undo with what came after it was confirmed, and gave back a value of A",
      content("k"),
      {
        table: "line",
        steps: [
          { w: "a" },
          { w: "b" },
          { w: "d", task: "other" },
          { undo: "b", as: "u", later: true },
          { settle: "confirm", as: "k" },
        ],
        deletions: of(["a"], ["b"]),
      },
    ],
    [
      "the table switched since the row was written",
      content("a"),
      {
        table: "line",
        steps: [{ w: "c" }, { w: "a" }, { w: "b" }, { change: "loosen" }],
        deletions: of(["a"], ["b"]),
      },
    ],
  ];
  it.each(cases)("%s", async (_, block, c) => {
    const ends = [
      ...Object.keys(c.deletions)
        .filter((x) => x !== "B")
        .map((x) => `x ${x}` as const),
      "c B" as const,
    ];
    const got = await h.play(c, ends);
    clears(got.cleared["A"], block);
    // Told before A is carried out, by the same judgement.
    expect(got.told[0]?.["B"]).toEqual({ state: "open", until: "A" });
    expect(got.refused).toEqual({
      "c B": { code: "internal", kind: "executed_deletion_on_row", appended: 0 },
    });
    expect(got.told[1]?.["B"]).toEqual({ state: "open", not: "row_erased A" });
    expect(got.left).toEqual([]);
    // Cancelled first, it goes through: only the order is in the way.
    expect((await h.play(c, ["c B", "x A"])).refused).toEqual({});
  });

  it("the candidate turned down stays so: refused, it does not come into effect", async () => {
    const c = cases[4]?.[2] as Case;
    expect((await h.play(c, ["x A", "c B"])).effective).toEqual(["c"]);
  });
});

describe("cancelled as if it had been first", () => {
  const two = { amount: "m", note: "n" };
  const K = { w: "k", from: "2026-10-10", to: "2026-12-01", ack: true } as const;
  const P = { w: "p", from: "2026-10-15", to: "2026-11-20" } as const;
  const corrected = [
    C,
    { w: "a", from: "2026-10-10", to: "2026-10-20" },
    { w: "d", from: "2026-11-01" },
    { w: "x", ev: ["x", "y"], from: "2026-10-10", seen: "a" },
    { w: "l", intent: "correct" },
    { w: "m", intent: "correct" },
  ] as const;
  const cases: readonly (readonly [string, RegExp | undefined, Case])[] = [
    ["writes one over the other", content("a"), { steps: [C, A, D], deletions: of(["a"], ["d"]) }],
    [
      "a row without time",
      content("a"),
      { table: "line", steps: [{ w: "c" }, { w: "a" }, { w: "b" }], deletions: of(["a"], ["b"]) },
    ],
    ["B confirmed before A", content("a"), { steps: [C, A, D], deletions: { B: ["d"], A: ["a"] } }],
    [
      "an undo that gave back a value not A's",
      content("a"),
      {
        table: "line",
        steps: [{ w: "a" }, { w: "c" }, { w: "b" }, { undo: "b", as: "u" }],
        deletions: of(["a"], ["b"]),
      },
    ],
    [
      "a conflict decided on, none of it A's",
      content("a"),
      {
        steps: [
          C,
          { w: "a", from: "2026-01-01", to: "2026-02-01" },
          D,
          { w: "x", from: "2026-11-01", to: "2026-12-01", seen: "c" },
          { decide: "keep_effective", as: "r" },
        ],
        deletions: of(["a"], ["x"]),
      },
    ],
    [
      "an interval that stops where A begins, no conflict decided on",
      span("b"),
      {
        steps: [
          C,
          { w: "a", from: "2026-11-20" },
          { w: "b", from: "2026-10-15" },
          { w: "d", from: "2026-10-20", to: "2026-11-01" },
        ],
        deletions: of(["a"], ["d"]),
      },
    ],
    [
      "A a revoke",
      span("a"),
      {
        steps: [C, { w: "a", intent: "revoke", from: "2026-11-01", to: "2026-11-10" }, D],
        deletions: of(["a"], ["d"]),
      },
    ],
    [
      "one write on the words of both: it stays away",
      content("m"),
      {
        table: "line",
        steps: [{ w: "c" }, { w: "m", ev: ["a", "b"] }],
        deletions: of(["a"], ["b"]),
      },
    ],
    [
      "the value and the interval each on words of its own, the interval's deleted by A",
      span("m"),
      {
        steps: [
          C,
          { w: "m", ev: ["v", "i"], by: { amount: [0], valid: [1] }, from: "2026-10-20" },
          D,
        ],
        deletions: of(["i"], ["d"]),
      },
    ],
    [
      "the same, the value's deleted by A",
      content("m"),
      {
        steps: [
          C,
          { w: "m", ev: ["v", "i"], by: { amount: [0], valid: [1] }, from: "2026-10-20" },
          D,
        ],
        deletions: of(["v"], ["d"]),
      },
    ],
    // The row is found though no block left cites what B deletes, and the corrections are given
    // again: what gave them went with A, with E and with the cancellation.
    [
      "a write on words of B and of E, corrected twice since",
      span("m"),
      { steps: corrected, deletions: { A: ["a"], B: ["x"], E: ["y"] } },
    ],
    [
      "the same, a correction deleted by B",
      span("m"),
      { steps: corrected, deletions: { A: ["a"], B: ["m"], E: ["x", "y"] } },
    ],
    [
      "two fields of one write, each on words of its own",
      content("m"),
      {
        steps: [
          C,
          { w: "m", ev: ["v", "o"], set: two, by: { amount: [0], note: [1] }, from: "2026-10-20" },
        ],
        deletions: of(["v"], ["o"]),
      },
    ],
    [
      "a change knowingly written over, and the block that says so cleared",
      /^k write\.base ack\//,
      { steps: [C, P, K], deletions: of(["p"], ["k"]) },
    ],
  ];
  it.each(cases)("%s", async (_, block, c) => {
    const others = Object.keys(c.deletions)
      .filter((x) => x !== "B")
      .map((x) => `x ${x}` as const);
    const first = await h.play(c, ["c B", ...others]);
    const after = await h.play(c, [...others, "c B"]);
    clears(after.cleared["A"], block);
    expect([first.refused, after.refused]).toEqual([{}, {}]);
    expect(after.state).toEqual(first.state);
    expect(marksMissing(first.marks, after.marks)).toEqual([]);
    expect([first.left, after.left]).toEqual([[], []]);
    // Nothing foretold that does not hold.
    expect(after.told[0]?.["B"]).toEqual({ state: "open" });
  });

  // A candidate on two pieces of evidence, taken by a decision that stays, and each deleted by one of
  // two deletions: A has taken all that B takes, and cleared what the decision gave. Cancelling B
  // changes nothing of the row, which only the positions B lists name, so it does not get in the way.
  const taken: readonly (readonly [string, Case])[] = [
    [
      "line",
      {
        table: "line",
        steps: [
          { w: "c" },
          { w: "a" },
          { w: "x", ev: ["x", "y"], seen: "c" },
          { decide: "take_candidate", as: "k" },
          { w: "l", set: two, seen: "a" },
        ],
        deletions: of(["y"], ["x"]),
      },
    ],
    [
      "meal",
      {
        table: "meal",
        steps: [
          { w: "c" },
          { w: "a", ev: ["a", "e"] },
          { w: "x", ev: ["x", "y"], seen: "c" },
          { decide: "take_candidate", as: "k" },
          { w: "l", seen: "x" },
          { w: "m", set: two },
        ],
        deletions: { E: ["a"], A: ["y"], B: ["x"] },
      },
    ],
    [
      "plan",
      {
        steps: [
          C,
          { w: "a", from: "2026-10-20", to: "2026-12-01" },
          { w: "x", ev: ["x", "y"], from: "2026-11-01", to: "2026-12-01", seen: "c" },
          { decide: "take_candidate", as: "k" },
          { w: "l", from: "2026-12-01" },
        ],
        deletions: of(["y"], ["x"]),
      },
    ],
  ];
  it.each(taken)(
    "a candidate taken, each of its two pieces of evidence deleted by one: %s",
    async (_, c) => {
      const others = Object.keys(c.deletions)
        .filter((x) => x !== "B")
        .map((x) => `x ${x}` as const);
      const first = await h.play(c, ["c B", ...others]);
      const after = await h.play(c, [...others, "c B"]);
      clears(after.cleared["A"], /^k write\.base fields\//);
      expect([first.refused, after.refused]).toEqual([{}, {}]);
      expect(after.state).toEqual(first.state);
      expect(marksMissing(first.marks, after.marks)).toEqual([]);
      expect([first.left, after.left]).toEqual([[], []]);
    },
  );

  // Writes over one another, one of them in conflict, and a revoke: every two of them, but for
  // those where A cleared what the candidate was in conflict with (delete-cancel.test.ts).
  const words = ["five", "four", "three", "none"];
  const pairs = words.flatMap((a) =>
    a === "four" ? [] : words.filter((b) => b !== a).map((b) => [a, b] as const),
  );
  it.each(pairs)("%s deleted by A, %s by B", async (a, b) => {
    const seen = "five";
    const c: Case = {
      steps: [
        { w: "five", from: "2026-10-01" },
        { w: "four", from: "2026-11-10", to: "2026-11-20", seen },
        { w: "three", from: "2026-09-01", to: "2026-12-01", seen },
        { w: "none", intent: "revoke", from: "2026-11-01", to: "2026-11-07", seen },
      ],
      deletions: of([a], [b]),
    };
    const first = await h.play(c, ["c B", "x A"]);
    const after = await h.play(c, ["x A", "c B"]);
    clears(after.cleared["A"], a === "none" ? span(a) : content(a));
    expect([first.refused, after.refused]).toEqual([{}, {}]);
    expect(after.state).toEqual(first.state);
    expect(marksMissing(first.marks, after.marks)).toEqual([]);
    expect([first.left, after.left]).toEqual([[], []]);
  });

  it("a candidate on two pieces of evidence, one deleted by each", async () => {
    const c: Case = {
      steps: [C, D, { w: "x", ev: ["a", "b"], from: "2026-11-01", to: "2026-12-01", seen: "c" }],
      deletions: of(["a"], ["b"]),
    };
    const first = await h.play(c, ["c B", "x A"]);
    const after = await h.play(c, ["x A", "c B"]);
    clears(after.cleared["A"], candidate("x"));
    expect([first.refused, after.refused]).toEqual([{}, {}]);
    expect(after.state).toEqual(first.state);
    expect(marksMissing(first.marks, after.marks)).toEqual([]);
  });
});

it("the whole row taken by the two together: a read affected before is still marked", async () => {
  const c: Case = {
    steps: [
      { w: "a", from: "2026-10-01" },
      { w: "x", from: "2026-10-20" },
      { read: true },
      // By another task than the one that read the row.
      { w: "n", set: { note: "n" }, from: "2026-11-10", task: "other" },
    ],
    // B confirmed first: carried out, A leaves no version of the row.
    deletions: { B: ["x"], A: ["a"] },
  };
  const first = await h.play(c, ["c B", "x A"]);
  const after = await h.play(c, ["x A", "c B"]);
  expect([first.refused, after.refused]).toEqual([{}, {}]);
  expect(after.state).toEqual(first.state);
  expect(first.marks.affected).toHaveLength(1);
  expect(after.marks.affected).toEqual(first.marks.affected);
  // Both carried out, nothing is left to mark.
  const both = await h.play(c, ["x A", "x B"]);
  expect([both.left, both.marks.affected]).toEqual([[], []]);
  expect(both.reads).toBe(0);
});

// The undo writes back what two writes gave that are still there, so nothing it gave is cleared;
// without `s1`, the write it undoes is the first that gives both required fields.
it.each(["line up", "turned round"])("an undo back to what two writes gave, %s", async (order) => {
  const A = ["s1", "s3"];
  const c: Case = {
    table: "pair",
    steps: [
      { w: "s1", set: { amount: "s1", owner: "s1" } },
      { w: "y" },
      { w: "z", set: { owner: "z" } },
      { w: "s2", set: { amount: "s2", owner: "s2" } },
      { w: "s3" },
      { undo: "s2", as: "u", later: true },
      { w: "n", set: { note: "n" } },
    ],
    deletions: order === "line up" ? { A, B: ["n"] } : { B: ["n"], A },
  };
  const first = await h.play(c, ["c B", "x A"]);
  const after = await h.play(c, ["x A", "c B"]);
  expect([first.refused, after.refused]).toEqual([{}, {}]);
  expect(after.state).toEqual(first.state);
  expect(marksMissing(first.marks, after.marks)).toEqual([]);
});

it("a declaration marked both times may give another reason, and is never unmarked", async () => {
  const c: Case = {
    table: "meal",
    steps: [
      { w: "w0" },
      { w: "a" },
      { w: "d" },
      { w: "x", seen: "a" },
      { decide: "keep_effective", as: "k" },
      { undo: "a", as: "u" },
      { read: true },
      { other: "rests", as: "r" },
      { w: "e", set: { note: "e" }, intent: "correct" },
    ],
    deletions: { B: ["x", "r"], A: ["a", "u"], E: ["e"] },
  };
  const first = await h.play(c, ["c B", "x A", "c E"]);
  const after = await h.play(c, ["x A", "c E", "c B"]);
  expect([first.refused, after.refused]).toEqual([{}, {}]);
  expect(after.state).toEqual(first.state);
  for (const x of [first, after])
    expect(Object.values(x.marks.premises).map((m) => JSON.parse(m).state)).toEqual(["changed"]);
  expect(marksMissing(first.marks, after.marks)).toEqual([]);

  const marks = (m: object) => ({ premises: { r: JSON.stringify(m) }, affected: [] });
  const [changed, current] = [
    marks({ state: "changed", reason: "correct" }),
    marks({ state: "current" }),
  ];
  expect(marksMissing(changed, current)).toHaveLength(1);
  expect(marksMissing(current, changed)).toHaveLength(1);
  expect(marksMissing(current, marks({ state: "changed", reason: "deleted" }))).toEqual([]);
});

describe("a third deletion, cancelled before", () => {
  /** `x` stops where `a` begins, and its interval is cleared with `a`. */
  const steps = [
    { w: "z", from: "2026-09-01" },
    { w: "a", from: "2026-11-20" },
    { w: "x", from: "2026-10-01" },
    { w: "b", from: "2026-12-10" },
    { w: "e", from: "2026-12-20" },
  ] as const;
  const words = { A: ["a"], B: ["b"], E: ["e"] } as const;
  for (const order of ["BAE", "ABE", "AEB"] as const)
    it.each([[["c E", "x A", "c B"]], [["x A", "c E", "c B"]]] as const)(
      `confirmed ${order}: %j`,
      async (ends) => {
        const c: Case = {
          steps,
          deletions: Object.fromEntries([...order].map((x) => [x, words[x as "A"]])),
        };
        const first = await h.play(c, ["c E", "c B", "x A"]);
        const after = await h.play(c, ends);
        clears(after.cleared["A"], span("x"));
        expect([first.refused, after.refused]).toEqual([{}, {}]);
        expect(after.state).toEqual(first.state);
        expect(marksMissing(first.marks, after.marks)).toEqual([]);
      },
    );
});

// Whichever comes first, the other is done after it, as one after the other is.
describe("carried out and cancelled at once", () => {
  const through: Case = { steps: [C, A, D], deletions: of(["a"], ["d"]) };
  const inTheWay: Case = {
    table: "line",
    steps: [{ w: "a" }, { w: "b" }, { undo: "b", as: "u" }],
    deletions: of(["a"], ["b"]),
  };
  it.each(["x A|c B", "c B|x A"] as const)("%s", async (ends) => {
    const both = await h.play(through, [ends]);
    expect([both.refused, both.left]).toEqual([{}, []]);
    expect(both.state).toEqual((await h.play(through, ["c B", "x A"])).state);

    const one = await h.play(inTheWay, [ends]);
    expect(one.left).toEqual([]);
    const refused = one.refused["c B"] !== undefined;
    if (refused) expect(one.refused["c B"]).toMatchObject({ kind: "executed_deletion_on_row" });
    const inOrder = await h.play(inTheWay, refused ? ["x A", "c B"] : ["c B", "x A"]);
    expect(one.state).toEqual(inOrder.state);
  });
});
