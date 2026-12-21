// The orders the restore's trial run tries (`searchOrder`; 07-scope-v1 «Execution and restore in
// this version»): at each beginning, the registry's order of the steps left, then each step that may
// come next (the confirmations in the registry's order, a withdrawal before the confirmation of a
// later deletion of any of the same source data, the tombstones after every confirmation and
// withdrawal); a refusal ruling out every order with the same steps up to it; at most
// `ORDERS_TRIED` orders past the registry's; and taken up again after some steps were made, the
// rest of the order found. A trial stands in for step 4. Fictional IDs.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { DeletionEntry, DeletionId } from "../store/anchor.ts";
import {
  ORDERS_TRIED,
  type RestoreRow,
  type RestoreStep,
  searchOrder,
} from "./restore-deletions.ts";

type Kind = "confirm" | "erase" | "cancel" | "tombstone";
type Steps = readonly (readonly [string, Kind, readonly number[]])[];

/** Steps by name and kind, each deleting `sources`; the entries they read their sources from. */
function stepsOf(xs: Steps) {
  const step = (k: Kind): RestoreStep =>
    k === "confirm" ? { kind: "confirm", origin: "restored_pending" } : { kind: k };
  const steps: RestoreRow[] = xs.map(([name, kind]) => ({
    deletion: name as DeletionId,
    registry: "pending",
    log: "none",
    step: step(kind),
  }));
  const entries = new Map(
    xs.map(([name, , sources]) => [
      name,
      { deletion: name, sources: sources as readonly Seq[] } as unknown as DeletionEntry,
    ]),
  );
  return { steps, entries, name: (o: readonly number[]) => o.map((i) => xs[i]?.[0]).join(" ") };
}

/**
 * The orders the search tries when every one is refused at its last step, in turn: at each
 * beginning the three rules allow (depth first, each next step in the registry's order), that
 * beginning and the registry's order of the steps left, each order once. Written from the rules.
 */
/** Every step in one group. */
const oneGroup = (steps: readonly unknown[]) => steps.map(() => 0);

function nodesOf(xs: Steps): string[] {
  const n = xs.length;
  const kind = (i: number) => (xs[i]?.[1] === "erase" ? "confirm" : xs[i]?.[1]);
  const allowed = (placed: readonly number[], i: number): boolean => {
    const left = [...Array(n).keys()].filter((j) => !placed.includes(j));
    if (kind(i) === "cancel") return true;
    if (kind(i) === "confirm")
      return (
        left.find((j) => kind(j) === "confirm") === i &&
        left.every(
          (j) =>
            !(
              j < i &&
              kind(j) === "cancel" &&
              (xs[j]?.[2] ?? []).some((s) => (xs[i]?.[2] ?? []).includes(s))
            ),
        )
      );
    return (
      left.every((j) => kind(j) === "tombstone") && left.find((j) => kind(j) === "tombstone") === i
    );
  };
  const out: string[] = [];
  const visit = (prefix: number[]) => {
    const order = [...prefix, ...[...Array(n).keys()].filter((i) => !prefix.includes(i))];
    const name = order.map((i) => xs[i]?.[0]).join(" ");
    if (!out.includes(name)) out.push(name);
    for (let i = 0; i < n; i++)
      if (!prefix.includes(i) && allowed(prefix, i)) visit([...prefix, i]);
  };
  visit([]);
  return out;
}

describe("the orders a restore tries", () => {
  // A withdrawn (src 1), B confirmed again (src 1, after A in the registry), C withdrawn (src 2),
  // T a tombstone, E confirmed again (src 3).
  const FIVE: Steps = [
    ["A", "cancel", [1]],
    ["B", "confirm", [1]],
    ["C", "cancel", [2]],
    ["T", "tombstone", [4]],
    ["E", "confirm", [3]],
  ];
  const five = stepsOf(FIVE);

  it("at each beginning the rules allow, the registry's order of the steps left, when every order is refused at its last step", async () => {
    const tried: string[] = [];
    const r = await searchOrder(five.steps, five.entries, oneGroup(five.steps), async (o) => {
      tried.push(five.name(o));
      return { at: o.length - 1 };
    });
    expect(tried).toEqual(nodesOf(FIVE));
    expect(tried).toEqual([
      "A B C T E",
      "A B C E T",
      "A B E C T",
      "A C B T E",
      "A C B E T",
      "C A B T E",
      "C A B E T",
    ]);
    expect(r).toEqual({ refused: { at: 4 }, tried: tried.length - 1, bound: false });
  });

  it("the registry's order first, alone where it is accepted", async () => {
    const tried: string[] = [];
    const r = await searchOrder(five.steps, five.entries, oneGroup(five.steps), async (o) => {
      tried.push(five.name(o));
      return undefined;
    });
    expect(tried).toEqual(["A B C T E"]);
    expect(r).toEqual({ order: [0, 1, 2, 3, 4], tried: 0, bound: false });
  });

  it("the first order accepted, the real run's", async () => {
    const tried: string[] = [];
    const r = await searchOrder(five.steps, five.entries, oneGroup(five.steps), async (o) => {
      tried.push(five.name(o));
      return five.name(o) === "A C B E T" ? undefined : { at: o.length - 1 };
    });
    expect(r).toEqual({ order: [0, 2, 1, 4, 3], tried: 4, bound: false });
    expect(tried).toEqual(["A B C T E", "A B C E T", "A B E C T", "A C B T E", "A C B E T"]);
  });

  it("a refusal rules out every order with the same steps up to the refused one", async () => {
    const tried: string[] = [];
    // Every order with A or C first refused at its first step.
    const r = await searchOrder(five.steps, five.entries, oneGroup(five.steps), async (o) => {
      tried.push(five.name(o));
      return { at: 0 };
    });
    expect(tried).toEqual(["A B C T E", "C A B T E"]);
    expect(r).toEqual({ refused: { at: 0 }, tried: 1, bound: false });
  });

  it("an erasure keeps the registry's order among the confirmations, as a confirmation does", async () => {
    const two = stepsOf([
      ["D1", "erase", [1]],
      ["D2", "erase", [2]],
    ]);
    const tried: string[] = [];
    const r = await searchOrder(two.steps, two.entries, oneGroup(two.steps), async (o) => {
      tried.push(two.name(o));
      return { at: 1 };
    });
    expect(tried).toEqual(["D1 D2"]);
    expect(r).toEqual({ refused: { at: 1 }, tried: 0, bound: false });
  });

  it("the registry's order alone with the search off", async () => {
    const tried: string[] = [];
    const r = await searchOrder(
      five.steps,
      five.entries,
      oneGroup(five.steps),
      async (o) => {
        tried.push(five.name(o));
        return { at: 4 };
      },
      false,
    );
    expect(tried).toEqual(["A B C T E"]);
    expect(r).toEqual({ refused: { at: 4 }, tried: 0, bound: false });
  });

  it(`at most ${ORDERS_TRIED} orders past the registry's`, async () => {
    const many = stepsOf(Array.from({ length: 6 }, (_, i) => [`W${i}`, "cancel", [i]] as const));
    let tried = 0;
    const r = await searchOrder(many.steps, many.entries, oneGroup(many.steps), async (o) => {
      tried++;
      return { at: o.length - 1 };
    });
    expect(tried).toBe(ORDERS_TRIED + 1);
    expect(r).toEqual({ refused: { at: 5 }, tried: ORDERS_TRIED, bound: true });
  });
});

describe("taken up again after some steps of the order found, the rest of it", () => {
  /**
   * A trial that refuses an order at the first step made before one it must follow (`follows`:
   * [x, y], x only after y), as live's refusals depend on what was made before.
   */
  const refusing =
    (names: readonly string[], follows: readonly (readonly [string, string])[]) =>
    async (o: readonly number[]) => {
      const made = o.map((i) => names[i] as string);
      const at = made.findIndex((x, k) => follows.some(([a, b]) => a === x && made.indexOf(b) > k));
      return at === -1 ? undefined : { at };
    };

  /** The search on `xs`, then again on the steps left after each first k of the order found. */
  async function resumed(xs: Steps, follows: readonly (readonly [string, string])[]) {
    const all = stepsOf(xs);
    const names = xs.map((x) => x[0]);
    const found = await searchOrder(
      all.steps,
      all.entries,
      oneGroup(all.steps),
      refusing(names, follows),
    );
    const order = (found.order ?? []).map((i) => names[i] as string);
    const rests: string[][] = [];
    for (let k = 1; k < order.length; k++) {
      // The steps left in the registry's order; those made no longer constrain them.
      const left = xs.filter((x) => order.slice(k).includes(x[0]));
      const s = stepsOf(left);
      const leftNames = left.map((x) => x[0]);
      const again = await searchOrder(
        s.steps,
        s.entries,
        oneGroup(s.steps),
        refusing(
          leftNames,
          follows.filter(([a, b]) => leftNames.includes(a) && leftNames.includes(b)),
        ),
      );
      rests.push((again.order ?? []).map((i) => leftNames[i] as string));
    }
    return { order, rests };
  }

  it("a tombstone first in the registry, two withdrawals live made in the other order", async () => {
    // T's tombstone on a row of its own; A's withdrawal refused while B is pending.
    const { order, rests } = await resumed(
      [
        ["T", "tombstone", [9]],
        ["A", "cancel", [1]],
        ["B", "cancel", [2]],
      ],
      [["A", "B"]],
    );
    expect(order).toEqual(["B", "T", "A"]);
    expect(rests).toEqual([["T", "A"], ["A"]]);
  });

  it.each([
    [[["C", "B"]]],
    [
      [
        ["C", "A"],
        ["E", "C"],
      ],
    ],
    [[["B", "A"]]],
    [[["E", "C"]]],
    [
      [
        ["T", "C"],
        ["A", "C"],
      ],
    ],
  ] as const)("five steps, refused where %j", async (follows) => {
    const { order, rests } = await resumed(
      [
        ["A", "cancel", [1]],
        ["B", "confirm", [1]],
        ["C", "cancel", [2]],
        ["T", "tombstone", [4]],
        ["E", "confirm", [3]],
      ],
      follows,
    );
    expect(order).toHaveLength(5);
    expect(rests).toEqual(order.slice(1).map((_, k) => order.slice(k + 1)));
  });
});

describe("groups of steps touching no row in common, each ordered apart with a bound of its own", () => {
  /**
   * `n` entities in the #1261 shape: on each, D1's withdrawal is refused while D2 is pending (live
   * cancelled D2, then D1). The registry's order: every D1 first, or each entity's D1 and D2 in turn.
   */
  function entities(n: number, interleaved: boolean) {
    const names = Array.from({ length: n }, (_, k) => String.fromCharCode(97 + k));
    const d1 = names.map((x, k) => [`D1${x}`, "cancel", [2 * k + 1]] as const);
    const d2 = names.map((x, k) => [`D2${x}`, "cancel", [2 * k + 2]] as const);
    const xs: Steps = interleaved
      ? names.flatMap((_, k) => [d1[k] as Steps[number], d2[k] as Steps[number]])
      : [...d1, ...d2];
    const s = stepsOf(xs);
    const groupOf = xs.map((x) => x[0].slice(2));
    const groups = groupOf.map((g) => names.indexOf(g));
    const follows = names.map((x) => [`D1${x}`, `D2${x}`] as const);
    const label = xs.map((x) => x[0]);
    const trial = async (o: readonly number[]) => {
      const made = o.map((i) => label[i] as string);
      const at = made.findIndex((x, k) => follows.some(([a, b]) => a === x && made.indexOf(b) > k));
      return at === -1 ? undefined : { at };
    };
    const valid = (o: readonly number[]) =>
      follows.every(
        ([a, b]) => o.findIndex((i) => label[i] === b) < o.findIndex((i) => label[i] === a),
      );
    return { s, groups, trial, valid };
  }

  it.each([
    [4, false],
    [9, false],
    [8, true],
    [9, true],
    [20, true],
  ] as const)(
    "%i entities (interleaved %s): an order is found, each group within its bound",
    async (n, interleaved) => {
      const e = entities(n, interleaved);
      const r = await searchOrder(e.s.steps, e.s.entries, e.groups, e.trial);
      expect(r.bound).toBe(false);
      expect(r.order !== undefined && e.valid(r.order)).toBe(true);
    },
  );

  it.each([
    [4, false],
    [9, true],
  ] as const)(
    "%i entities (interleaved %s) in one group: refused at the bound",
    async (n, interleaved) => {
      const e = entities(n, interleaved);
      const r = await searchOrder(e.s.steps, e.s.entries, oneGroup(e.s.steps), e.trial);
      expect(r).toMatchObject({ bound: true, tried: ORDERS_TRIED });
      expect(r.order).toBeUndefined();
    },
  );

  it("at the bound, the refusal named is that of the group that reached it, not the registry's order's", async () => {
    // Group 1 (B1, B2): B1 refused while B2 is pending; group 0 (A1 to A4): every order refused at
    // its last A. The registry's order is refused at B1; the bound is reached in group 0.
    const xs: Steps = [
      ["B1", "cancel", [5]],
      ["B2", "cancel", [6]],
      ["A1", "cancel", [1]],
      ["A2", "cancel", [2]],
      ["A3", "cancel", [3]],
      ["A4", "cancel", [4]],
    ];
    const s = stepsOf(xs);
    const r = await searchOrder(s.steps, s.entries, [1, 1, 0, 0, 0, 0], async (o) => {
      if (o.indexOf(0) < o.indexOf(1)) return { at: o.indexOf(0) };
      return { at: Math.max(...[2, 3, 4, 5].map((i) => o.indexOf(i))) };
    });
    expect(r).toEqual({ refused: { at: 5 }, tried: ORDERS_TRIED, bound: true });
  });

  it("a group with no order accepted ends the search there, the other groups' orders not tried again", async () => {
    // Group 0 (A1 to A3): A1 refused while A2 is pending; group 1 (B1, B2): every order refused at
    // its last B. Once group 1 is shown to have no order after A2, the other beginnings of group 0
    // (A3 first, ...) would only fail on group 1 again.
    const xs: Steps = [
      ["A1", "cancel", [1]],
      ["A2", "cancel", [2]],
      ["A3", "cancel", [3]],
      ["B1", "cancel", [4]],
      ["B2", "cancel", [5]],
    ];
    const s = stepsOf(xs);
    const tried: string[] = [];
    const r = await searchOrder(s.steps, s.entries, [0, 0, 0, 1, 1], async (o) => {
      tried.push(s.name(o));
      if (o.indexOf(0) < o.indexOf(1)) return { at: o.indexOf(0) };
      return { at: Math.max(o.indexOf(3), o.indexOf(4)) };
    });
    expect(tried).toEqual([
      "A1 A2 A3 B1 B2",
      "A2 A1 A3 B1 B2",
      "A2 B1 A1 A3 B2",
      "A2 B1 B2 A1 A3",
      "A2 B2 A1 A3 B1",
      "A2 B2 B1 A1 A3",
    ]);
    // Named: group 1's first refusal (B2, the last of the second try), its 4 tries.
    expect(r).toEqual({ refused: { at: 4 }, tried: 4, bound: false });
  });

  it("taken up again after each first k steps of the order found, the rest of it", async () => {
    for (const [n, interleaved] of [
      [4, false],
      [9, true],
    ] as const) {
      const e = entities(n, interleaved);
      const found = await searchOrder(e.s.steps, e.s.entries, e.groups, e.trial);
      const order = found.order ?? [];
      for (let k = 1; k < order.length; k++) {
        // The steps left in the registry's order, with their groups; the trial on the log the first
        // k left: it knows those k as made.
        const left = [...order.slice(k)].sort((a, b) => a - b);
        const sub = {
          steps: left.map((i) => e.s.steps[i] as RestoreRow),
          groups: left.map((i) => e.groups[i] as number),
        };
        const again = await searchOrder(sub.steps, e.s.entries, sub.groups, async (o) => {
          const r = await e.trial([...order.slice(0, k), ...o.map((j) => left[j] as number)]);
          return r === undefined ? undefined : { at: r.at - k };
        });
        expect({ n, k, rest: (again.order ?? []).map((j) => left[j]) }).toEqual({
          n,
          k,
          rest: order.slice(k),
        });
      }
    }
  });
});
