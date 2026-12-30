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
import type { ReadTx } from "../store/ports.ts";
import {
  groupsOf,
  ORDERS_TRIED,
  type RestoreRow,
  type RestoreStep,
  searchGroups,
  searchOrder,
  stepsOf as splitErasures,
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

/** A step's name: an erasure's two steps `c:D` and `t:D`, a tombstone `t:D`. */
const nameOf = (r: RestoreRow) =>
  r.part === "confirmation"
    ? `c:${r.deletion}`
    : r.part === "tombstone" || r.step.kind === "tombstone"
      ? `t:${r.deletion}`
      : r.deletion;

/**
 * The steps of rows in the registry's order (`stepsOf`): `erased` deletions to carry out again (an
 * erasure, two steps each), then `more`; `tails`, erasures whose confirmation is made already (a
 * tombstone row, as a re-entry finds them), in their places. Each deletes source data of its own.
 */
function erasures(erased: readonly string[], more: Steps = [], tails: readonly string[] = []) {
  const rows: RestoreRow[] = [
    ...erased.map(
      (d) =>
        ({
          deletion: d as DeletionId,
          registry: "executed",
          log: tails.includes(d) ? "pending" : "none",
          step: { kind: tails.includes(d) ? "tombstone" : "erase" },
          ...(tails.includes(d) ? { part: "tombstone" } : {}),
        }) as RestoreRow,
    ),
    ...stepsOf(more).steps,
  ];
  const steps = splitErasures(rows);
  const entries = new Map([
    ...erased.map(
      (d, i) =>
        [
          d,
          { deletion: d, sources: [100 + i] as readonly Seq[] } as unknown as DeletionEntry,
        ] as const,
    ),
    ...stepsOf(more).entries,
  ]);
  return {
    steps,
    entries,
    names: steps.map(nameOf),
    name: (o: readonly number[]) => o.map((i) => nameOf(steps[i] as RestoreRow)).join(" "),
  };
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

  it("an erasure is two steps: its confirmation keeps the registry's order among the confirmations, its tombstone comes after them", async () => {
    const two = erasures(["D1", "D2"]);
    const tried: string[] = [];
    // Every order refused at D2's confirmation: D1's is never tried after it.
    const r = await searchOrder(two.steps, two.entries, oneGroup(two.steps), async (o) => {
      tried.push(two.name(o));
      return { at: o.indexOf(2) };
    });
    expect(tried).toEqual(["c:D1 t:D1 c:D2 t:D2", "c:D1 c:D2 t:D1 t:D2"]);
    expect(r).toEqual({ refused: { at: 2 }, tried: 1, bound: false, limit: ORDERS_TRIED });
  });

  it("two erasures of one row (#1329): the registry's order first, its tombstones then after both confirmations", async () => {
    const two = erasures(["D1", "D2"]);
    const tried: string[] = [];
    // D2's confirmation refused once D1's tombstone is made, as on a row a deletion was carried
    // out on.
    const r = await searchOrder(two.steps, two.entries, oneGroup(two.steps), async (o) => {
      tried.push(two.name(o));
      return o.indexOf(1) < o.indexOf(2) ? { at: o.indexOf(2) } : undefined;
    });
    expect(tried).toEqual(["c:D1 t:D1 c:D2 t:D2", "c:D1 c:D2 t:D1 t:D2"]);
    expect(r).toEqual({ order: [0, 2, 1, 3], tried: 1, bound: false });
  });

  it("a tombstone the restored log lacks first in the registry, an erasure after it: its tombstone tried right after its confirmation first, as when they were one step", async () => {
    const xs = erasures(["D"]);
    const steps = [
      {
        deletion: "T" as DeletionId,
        registry: "executed",
        log: "pending",
        step: { kind: "tombstone" },
      } as RestoreRow,
      ...xs.steps,
    ];
    const names = steps.map(nameOf);
    const tried: string[] = [];
    // D's confirmation refused after T's tombstone; T's after D's, accepted.
    const r = await searchOrder(steps, xs.entries, oneGroup(steps), async (o) => {
      tried.push(o.map((i) => names[i]).join(" "));
      return o.indexOf(0) < o.indexOf(1) ? { at: o.indexOf(1) } : undefined;
    });
    expect(tried).toEqual(["t:T c:D t:D", "c:D t:D t:T"]);
    expect(r).toEqual({ order: [1, 2, 0], tried: 1, bound: false });
  });

  it("the registry's order accepted: each erasure's tombstone right after its confirmation, as one step had it", async () => {
    const xs = erasures(["D1", "D2"], [["A", "cancel", [3]]]);
    const tried: string[] = [];
    const r = await searchOrder(xs.steps, xs.entries, oneGroup(xs.steps), async (o) => {
      tried.push(xs.name(o));
      return undefined;
    });
    expect(tried).toEqual(["c:D1 t:D1 c:D2 t:D2 A"]);
    expect(r).toEqual({ order: [0, 1, 2, 3, 4], tried: 0, bound: false });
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

describe("an erasure's two steps, taken up again between them (#1329)", () => {
  it("one row: T carried out (its confirmation in the backup), D1 erased, A withdrawn, D2 erased; stopped after each step of the order found, the rest of it", async () => {
    // On the row, a confirmation or a withdrawal is refused once a tombstone was made.
    const refusing = async (made: readonly string[]) => {
      const at = made.findIndex(
        (x, k) => !x.startsWith("t:") && made.slice(0, k).some((y) => y.startsWith("t:")),
      );
      return at === -1 ? undefined : { at };
    };
    const reg = ["T", "D1", "A", "D2"];
    const all = erasures(["D1", "D2"], [["A", "cancel", [7]]]);
    // T first in the registry: a tombstone the restored log lacks alone.
    const first = {
      ...all,
      steps: [
        {
          deletion: "T" as DeletionId,
          registry: "executed",
          log: "pending",
          step: { kind: "tombstone" },
        } as RestoreRow,
        ...all.steps,
      ].sort((x, y) => reg.indexOf(x.deletion) - reg.indexOf(y.deletion)),
    };
    const names = first.steps.map(nameOf);
    expect(names).toEqual(["t:T", "c:D1", "t:D1", "A", "c:D2", "t:D2"]);
    const found = await searchOrder(first.steps, all.entries, oneGroup(first.steps), (o) =>
      refusing(o.map((i) => names[i] as string)),
    );
    const order = (found.order ?? []).map((i) => names[i] as string);
    expect(order).toEqual(["c:D1", "A", "c:D2", "t:D1", "t:D2", "t:T"]);
    for (let k = 1; k < order.length; k++) {
      const made = order.slice(0, k);
      // The rows a re-entry reads, in the registry's order: an erasure whose confirmation is made
      // is a tombstone row; those made whole, and the other steps made, are gone.
      const erased = ["D1", "D2"].filter((d) => !made.includes(`t:${d}`));
      const tails = erased.filter((d) => made.includes(`c:${d}`));
      const left = erasures(erased, made.includes("A") ? [] : [["A", "cancel", [7]]], tails);
      const rows = [
        ...(made.includes("t:T") ? [] : [first.steps[0] as RestoreRow]),
        ...left.steps,
      ].sort((a, b) => reg.indexOf(a.deletion) - reg.indexOf(b.deletion));
      const leftNames = rows.map(nameOf);
      const again = await searchOrder(rows, left.entries, oneGroup(rows), (o) =>
        refusing([...made, ...o.map((i) => leftNames[i] as string)]).then((r) =>
          r === undefined ? undefined : { at: r.at - k },
        ),
      );
      expect({ k, rest: (again.order ?? []).map((i) => leftNames[i]) }).toEqual({
        k,
        rest: order.slice(k),
      });
    }
  });
});

describe("an erasure's two steps apart only where no order keeps them together", () => {
  type Row = readonly [string, "confirm" | "erase" | "cancel" | "tombstone"];
  const rowsOf = (xs: readonly Row[]): RestoreRow[] =>
    xs.map(
      ([d, kind]) =>
        ({
          deletion: d as DeletionId,
          registry: "executed",
          log: "none",
          step: kind === "confirm" ? { kind, origin: "restored_pending" } : { kind },
        }) as RestoreRow,
    );
  const entriesOf = (xs: readonly Row[]) =>
    new Map(xs.map(([d], i) => [d, { deletion: d, sources: [i + 1] } as unknown as DeletionEntry]));
  /** The index of the first step refused of the steps made, by name; undefined: accepted. */
  type Refuse = (made: readonly string[]) => number | undefined;

  /**
   * The search on `xs`: its order by name (an erasure `c:D t:D`). `asOne`: each erasure one step,
   * refused where either of its two is, as before they were two.
   */
  async function search(xs: readonly Row[], refuse: Refuse, asOne: boolean) {
    const steps = asOne ? rowsOf(xs) : splitErasures(rowsOf(xs));
    const names = steps.map((r) =>
      asOne && r.step.kind === "erase" ? [`c:${r.deletion}`, `t:${r.deletion}`] : [nameOf(r)],
    );
    const r = await searchOrder(steps, entriesOf(xs), oneGroup(steps), async (o) => {
      const at = refuse(o.flatMap((i) => names[i] as string[]));
      if (at === undefined) return undefined;
      let k = 0;
      for (let made = 0; ; k++) {
        made += (names[o[k] as number] as string[]).length;
        if (at < made) return { at: k };
      }
    });
    return { ...r, made: r.order?.flatMap((i) => names[i] as string[]) };
  }

  it("D1 erased, Y1 and Y2 confirmed again, K withdrawn, accepted only with K first: found in the tries it took as one step, not lost at the bound", async () => {
    const xs: Row[] = [
      ["D1", "erase"],
      ["Y1", "confirm"],
      ["Y2", "confirm"],
      ["K", "cancel"],
    ];
    const refuse: Refuse = (made) => (made[0] === "K" ? undefined : made.length - 1);
    const one = await search(xs, refuse, true);
    const two = await search(xs, refuse, false);
    expect(one).toMatchObject({ made: ["K", "c:D1", "t:D1", "Y1", "Y2"], tried: 3, bound: false });
    expect(two).toMatchObject({ made: one.made, tried: 3, bound: false });
  });

  it("taken apart, at most as many orders more, and the bound given is of both rounds", async () => {
    const xs: Row[] = [
      ["D1", "erase"],
      ["A", "cancel"],
      ["B", "cancel"],
      ["C", "cancel"],
      ["D", "cancel"],
    ];
    const last: Refuse = (made) => made.length - 1;
    expect(await search(xs, last, true)).toMatchObject({ tried: ORDERS_TRIED, bound: true });
    expect(await search(xs, last, false)).toMatchObject({
      tried: 2 * ORDERS_TRIED,
      bound: true,
      limit: 2 * ORDERS_TRIED,
    });
  });

  it.each([
    [2, 1],
    [3, 2],
    [4, 3],
    [9, 8],
  ])(
    "%i deletions of one row, all carried out: every confirmation, then every tombstone, found in %i tries",
    async (n, tried) => {
      const names = Array.from({ length: n }, (_, i) => `D${i}`);
      // Live's rule: nothing is confirmed on a row a deletion of which was carried out.
      const refuse: Refuse = (made) => {
        const first = made.findIndex((x) => x.startsWith("t:"));
        const at = made.findIndex((x, k) => k > first && x.startsWith("c:"));
        return first === -1 || at === -1 ? undefined : at;
      };
      const xs = names.map((d): Row => [d, "erase"]);
      expect((await search(xs, refuse, true)).made).toBeUndefined();
      expect(await search(xs, refuse, false)).toMatchObject({
        made: [...names.map((d) => `c:${d}`), ...names.map((d) => `t:${d}`)],
        tried,
        bound: false,
      });
    },
  );

  it("a refusal's bound is what it could try: no more than the first round's where none took the steps apart", async () => {
    const xs: Row[] = [
      ["D1", "erase"],
      ["D2", "erase"],
    ];
    const r = await search(xs, () => 0, false);
    expect(r).toMatchObject({ tried: 0, bound: false });
    expect(r.limit).toBeUndefined();
  });

  it("a whole slot's erasure stays one step, its two events committed together", () => {
    const [w] = rowsOf([["W", "erase"]]) as [RestoreRow];
    expect(splitErasures([{ ...w, slotId: "S" }])).toEqual([{ ...w, slotId: "S" }]);
    expect(splitErasures([w]).map((r) => r.part)).toEqual(["confirmation", "tombstone"]);
  });

  it("a whole slot's confirmation never between the two steps of an erasure in its slot", async () => {
    const [d, w] = rowsOf([
      ["D", "erase"],
      ["W", "confirm"],
    ]) as [RestoreRow, RestoreRow];
    const steps = splitErasures([
      { ...d, inSlot: "S" },
      { ...w, slotId: "S" },
    ]);
    const tried: string[] = [];
    await searchOrder(
      steps,
      entriesOf([
        ["D", "erase"],
        ["W", "confirm"],
      ]),
      oneGroup(steps),
      async (o) => {
        tried.push(o.map((i) => nameOf(steps[i] as RestoreRow)).join(" "));
        return { at: o.length - 1 };
      },
    );
    expect(tried).toEqual(["c:D t:D W"]);
    // Taken up again between the two: the tombstone first, and no order with it after.
    const again = [
      { ...(steps[1] as RestoreRow), log: "pending", step: { kind: "tombstone" } } as RestoreRow,
      steps[2] as RestoreRow,
    ];
    const second: string[] = [];
    await searchOrder(
      again,
      entriesOf([
        ["D", "erase"],
        ["W", "confirm"],
      ]),
      oneGroup(again),
      async (o) => {
        second.push(o.map((i) => nameOf(again[i] as RestoreRow)).join(" "));
        return { at: o.length - 1 };
      },
    );
    expect(second).toEqual(["t:D W"]);
  });

  /** Random rows and refusals: whether a step is refused is drawn from the steps made up to it. */
  function drawn(seed: number): { xs: Row[]; refuse: Refuse } {
    const hash = (text: string) => {
      let h = 2166136261 ^ seed;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
    };
    const kinds = ["erase", "erase", "confirm", "cancel", "tombstone"] as const;
    const xs = Array.from(
      { length: 2 + Math.floor(hash("n") * 6) },
      (_, i): Row => [`D${i}`, kinds[Math.floor(hash(`k${i}`) * kinds.length)] as Row[1]],
    );
    const odds = hash("odds") * 0.6;
    const refuse: Refuse = (made) => {
      const at = made.findIndex((_, k) => hash(made.slice(0, k + 1).join(" ")) < odds);
      return at === -1 ? undefined : at;
    };
    return { xs, refuse };
  }

  it("every order found with each erasure one step is found, the same one in as many tries; and taken up again after each step, the rest of the order found", async () => {
    const seen = { asOne: 0, apart: 0, resumed: 0 };
    for (let seed = 0; seed < 4000; seed++) {
      const { xs, refuse } = drawn(seed);
      const one = await search(xs, refuse, true);
      const two = await search(xs, refuse, false);
      if (one.made !== undefined) {
        expect({ seed, made: two.made, tried: two.tried }).toEqual({
          seed,
          made: one.made,
          tried: one.tried,
        });
        seen.asOne++;
      } else if (two.made !== undefined) seen.apart++;
      const made = two.made ?? [];
      for (let k = 1; k < made.length; k++) {
        // The rows a re-entry reads: an erasure whose confirmation alone is made is a tombstone
        // row, its second step; what is made whole is gone.
        const done = made.slice(0, k);
        const left = splitErasures(rowsOf(xs)).filter((r) => !done.includes(nameOf(r)));
        const rows = left.map((r) =>
          r.part === "tombstone" && done.includes(`c:${r.deletion}`)
            ? ({ ...r, log: "pending", step: { kind: "tombstone" } } as RestoreRow)
            : r,
        );
        const names = rows.map(nameOf);
        const again = await searchOrder(rows, entriesOf(xs), oneGroup(rows), async (o) => {
          const at = refuse([...done, ...o.map((i) => names[i] as string)]);
          return at === undefined ? undefined : { at: at - k };
        });
        expect({ seed, k, rest: again.order?.map((i) => names[i]) }).toEqual({
          seed,
          k,
          rest: made.slice(k),
        });
        seen.resumed++;
      }
    }
    // Both rounds are reached, by many draws.
    expect(seen.asOne).toBeGreaterThan(500);
    expect(seen.apart).toBeGreaterThan(50);
    expect(seen.resumed).toBeGreaterThan(2000);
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
    // its last A. The registry's order is refused at B1; group 1 is ordered, group 0 reaches its
    // bound.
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
      if (o.includes(0) && o.includes(1) && o.indexOf(0) < o.indexOf(1))
        return { at: o.indexOf(0) };
      const as = [2, 3, 4, 5].map((i) => o.indexOf(i)).filter((x) => x >= 0);
      return as.length > 0 ? { at: Math.max(...as) } : undefined;
    });
    expect(r).toEqual({ refused: { at: 3 }, tried: ORDERS_TRIED, bound: true });
  });

  it("a group with no order accepted: refused, naming it, the other groups' orders not tried again", async () => {
    // Group 0 (A1 to A3): A1 refused while A2 is pending; group 1 (B1, B2): every order refused at
    // its last B.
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
      if (o.includes(0) && o.includes(1) && o.indexOf(0) < o.indexOf(1))
        return { at: o.indexOf(0) };
      const bs = [3, 4].map((i) => o.indexOf(i)).filter((x) => x >= 0);
      return bs.length > 0 ? { at: Math.max(...bs) } : undefined;
    });
    // The whole in the registry's order; group 0 alone, then group 1 alone.
    expect(tried).toEqual(["A1 A2 A3 B1 B2", "A1 A2 A3", "A2 A1 A3", "B1 B2", "B2 B1"]);
    expect(r).toEqual({ refused: { at: 1 }, tried: 1, bound: false });
  });

  /**
   * `n` withdrawals of one group live made newest first: each refused while a later one (in the
   * registry) is pending. Before them in the registry, with `others`, a step of another group.
   */
  function newestFirst(n: number, others: boolean) {
    const xs: Steps = [
      ...(others ? ([["X", "cancel", [99]]] as const) : []),
      ...Array.from({ length: n }, (_, k) => [`W${k + 1}`, "cancel", [k + 1]] as const),
    ];
    const s = stepsOf(xs);
    const label = xs.map((x) => x[0]);
    const groups = label.map((x) => (x === "X" ? 1 : 0));
    let tries = 0;
    const trial = async (o: readonly number[]) => {
      tries++;
      const made = o.map((i) => label[i] as string);
      const at = made.findIndex(
        (x, k) => x !== "X" && made.slice(k + 1).some((y) => y !== "X" && y > x),
      );
      return at === -1 ? undefined : { at };
    };
    return { s, groups, trial, tries: () => tries };
  }

  it.each([
    [3, 3],
    [4, 6],
  ] as const)(
    "%i withdrawals made newest first take %i tries, with or without another group's step first in the registry",
    async (n, need) => {
      for (const others of [false, true]) {
        const e = newestFirst(n, others);
        const r = await searchOrder(e.s.steps, e.s.entries, e.groups, e.trial);
        expect({ others, bound: r.bound, tried: r.tried }).toEqual({
          others,
          bound: false,
          tried: need,
        });
        expect(
          r.order
            ?.filter((i) => (e.s.steps[i] as RestoreRow).deletion !== "X")
            .map((i) => e.s.steps[i]?.deletion),
        ).toEqual(Array.from({ length: n }, (_, k) => `W${n - k}`));
      }
    },
  );

  it("5 withdrawals made newest first need 10 tries: refused at the bound of 8", async () => {
    for (const others of [false, true]) {
      const e = newestFirst(5, others);
      const r = await searchOrder(e.s.steps, e.s.entries, e.groups, e.trial);
      expect({ others, bound: r.bound, tried: r.tried }).toEqual({
        others,
        bound: true,
        tried: ORDERS_TRIED,
      });
    }
  });

  it("two groups with their steps between each other's: each counts its own tries, as alone", async () => {
    // A and B: three withdrawals each, made newest first; in the registry A1 B1 A2 B2 A3 B3.
    const xs: Steps = ["A1", "B1", "A2", "B2", "A3", "B3"].map(
      (x, k) => [x, "cancel", [k + 1]] as const,
    );
    const s = stepsOf(xs);
    const label = xs.map((x) => x[0]);
    const trial = async (o: readonly number[]) => {
      const made = o.map((i) => label[i] as string);
      const at = made.findIndex((x, k) => made.slice(k + 1).some((y) => y[0] === x[0] && y > x));
      return at === -1 ? undefined : { at };
    };
    const both = await searchOrder(s.steps, s.entries, [0, 1, 0, 1, 0, 1], trial);
    const alone = newestFirst(3, false);
    const one = await searchOrder(alone.s.steps, alone.s.entries, alone.groups, alone.trial);
    expect(both).toMatchObject({ bound: false, tried: 2 * one.tried });
    // Merged: each next step the one among the groups' next steps that comes first in the registry.
    expect(both.order?.map((i) => label[i])).toEqual(["A3", "A2", "A1", "B3", "B2", "B1"]);
  });

  it("each group ordered alone, the merged order refused: the restore refused with that refusal, the groups' tries summed", async () => {
    // A1 refused while A2 is pending (group 0); B alone passes (group 1); any order holding a step
    // of each group refused at the second group's first step: the groups are not independent,
    // and only the whole try shows it.
    const xs: Steps = [
      ["A1", "cancel", [1]],
      ["B1", "cancel", [3]],
      ["A2", "cancel", [2]],
    ];
    const s = stepsOf(xs);
    const tried: string[] = [];
    const r = await searchOrder(s.steps, s.entries, [0, 1, 0], async (o) => {
      tried.push(s.name(o));
      if (o.includes(0) && o.includes(2) && o.indexOf(0) < o.indexOf(2))
        return { at: o.indexOf(0) };
      const a = o.findIndex((i) => i !== 1);
      const b = o.indexOf(1);
      if (a !== -1 && b !== -1) return { at: Math.max(a, b) };
      return undefined;
    });
    expect(tried).toEqual(["A1 B1 A2", "A1 A2", "A2 A1", "B1", "B1 A2 A1"]);
    expect(r).toEqual({ refused: { at: 1 }, tried: 1, bound: false });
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

describe("the groups of steps (groupsOf)", () => {
  /** A read transaction whose events at `rows` (seq to "table row") are on those rows. */
  const tx = (rows: Record<number, string>) =>
    ({
      query: async () => ({
        rows: Object.entries(rows).map(([seq, at]) => {
          const [table, row] = at.split(" ");
          return { seq, target_table: table, target_row: row };
        }),
      }),
    }) as unknown as ReadTx;
  const entry = (deletion: string, sources: number[], positions: number[]) =>
    ({
      deletion,
      sources,
      positions: positions.map((seq) => ({ seq, path: "text" })),
    }) as unknown as DeletionEntry;
  const step = (deletion: string) =>
    ({ deletion, registry: "pending", log: "none", step: { kind: "cancel" } }) as RestoreRow;

  it("deletions of the same source data are one group, with no row in common", async () => {
    const entries = [entry("A", [5], []), entry("B", [5], []), entry("C", [6], [])];
    const g = await groupsOf(tx({}), [step("A"), step("B"), step("C")], entries);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).not.toBe(g[0]);
  });

  it("deletions touching one row are one group, joined through an entry with no step", async () => {
    const entries = [
      entry("A", [1], [10]),
      entry("X", [2], [11, 12]),
      entry("B", [3], [13]),
      entry("C", [4], [14]),
    ];
    const rows = { 10: "t1 r1", 11: "t1 r1", 12: "t1 r2", 13: "t1 r2", 14: "t1 r3" };
    const g = await groupsOf(tx(rows), [step("A"), step("B"), step("C")], entries);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).not.toBe(g[0]);
  });
});

describe("larger groups, where the smaller ones find no order (searchGroups)", () => {
  /** Twelve withdrawals, each of source data of its own. */
  const names = Array.from({ length: 12 }, (_, i) => `D${i + 1}`);
  const { steps, entries, name } = stepsOf(names.map((d, i) => [d, "cancel", [i + 1]] as const));
  /** Accepted when `first` comes before `then`; refused at `then` otherwise. */
  const needs = (first: number, then: number) => {
    const seen: string[] = [];
    return {
      seen,
      trial: async (o: readonly number[]) => {
        seen.push(name(o));
        const [a, b] = [o.indexOf(first), o.indexOf(then)];
        return b >= 0 && (a < 0 || a > b) ? { at: b } : undefined;
      },
    };
  };
  const apart = steps.map((_, i) => i);
  const together = steps.map(() => 0);
  const pair = steps.map((_, i) => (i === 1 ? 0 : i));

  it("an order only the larger groups have is found", async () => {
    const t = needs(1, 0);
    expect((await searchOrder(steps, entries, apart, t.trial)).order).toBeUndefined();
    const r = await searchGroups(steps, entries, [apart, pair], t.trial);
    expect(r.order?.slice(0, 2)).toEqual([1, 0]);
    expect(r.order).toHaveLength(12);
  });

  it("an order the smaller groups have is taken, where the larger reach the bound", async () => {
    // The last must come before the first: ten others are tried there before it in one group.
    const t = needs(11, 0);
    const small = steps.map((_, i) => (i === 11 ? 0 : i));
    expect(await searchOrder(steps, entries, together, t.trial)).toMatchObject({ bound: true });
    const r = await searchGroups(steps, entries, [small, together], t.trial);
    expect(r).toMatchObject({ bound: false });
    expect(r.order).toEqual([...apart.slice(1), 0]);
  });

  it("the same groups are not searched again; a refusal is the last search's", async () => {
    const t = needs(1, 0);
    const once = await searchOrder(steps, entries, apart, t.trial);
    const n = t.seen.length;
    expect(await searchGroups(steps, entries, [apart, [...apart]], t.trial)).toEqual(once);
    expect(t.seen).toHaveLength(2 * n);
    const late = needs(11, 0);
    expect(await searchGroups(steps, entries, [apart, together], late.trial)).toMatchObject({
      tried: ORDERS_TRIED,
      bound: true,
    });
  });

  it("each round is tried where those before it find none, the same groups once", async () => {
    const t = needs(11, 0);
    const small = steps.map((_, i) => (i === 11 ? 0 : i));
    const r = await searchGroups(steps, entries, [apart, together, [...apart], small], t.trial);
    expect(r.order).toEqual([...apart.slice(1), 0]);
    const n = t.seen.length;
    const without = needs(11, 0);
    await searchGroups(steps, entries, [apart, together, small], without.trial);
    expect(without.seen).toHaveLength(n);
  });
});

describe("a whole slot's withdrawal and the privacy deletions of its slot", () => {
  /** P1…Pn withdrawn in slot S, then W withdrawn, which freezes S in the restored log. */
  const frozen = (n: number) => {
    const steps: RestoreRow[] = [
      ...Array.from(
        { length: n },
        (_, i): RestoreRow => ({
          deletion: `P${i + 1}` as DeletionId,
          registry: "cancelled",
          log: "pending",
          step: { kind: "cancel" },
          inSlot: "S",
        }),
      ),
      {
        deletion: "W" as DeletionId,
        registry: "cancelled",
        log: "pending",
        step: { kind: "cancel" },
        slotId: "S",
      },
    ];
    const entries = new Map(
      steps.map((s) => [
        s.deletion as string,
        { deletion: s.deletion, sources: [] } as unknown as DeletionEntry,
      ]),
    );
    return { steps, entries };
  };
  /** Refused at the first privacy step before W: it meets a frozen slot. */
  const trial = (steps: readonly RestoreRow[]) => async (o: readonly number[]) => {
    const w = o.findIndex((i) => steps[i]?.slotId !== undefined);
    return w === 0 ? undefined : { at: 0 };
  };

  it("9 withdrawals listed before it in the registry: its withdrawal is tried first, within the bound", async () => {
    const { steps, entries } = frozen(9);
    const r = await searchOrder(steps, entries, oneGroup(steps), trial(steps));
    expect(r.order?.[0]).toBe(9);
    expect(r).toMatchObject({ tried: 1, bound: false });
  });
});

describe("the groups of a whole slot's deletion (groupsOf)", () => {
  it("a privacy deletion whose source is in the slot of a whole slot's deletion is in its group, listed by it or not", async () => {
    const tx = {
      query: async (sql: string) => ({
        rows: /FROM sources/.test(sql)
          ? [
              { seq: 5, slot_id: "S" },
              { seq: 6, slot_id: "T" },
            ]
          : [],
      }),
    } as unknown as ReadTx;
    const entries = [
      { deletion: "P", sources: [5], positions: [] },
      { deletion: "W", sources: [], positions: [], slotId: "S", deletions: [] },
      { deletion: "Q", sources: [6], positions: [] },
    ] as unknown as DeletionEntry[];
    const step = (deletion: string, slotId?: string) =>
      ({
        deletion,
        registry: "pending",
        log: "none",
        step: { kind: "cancel" },
        ...(slotId !== undefined ? { slotId } : {}),
      }) as RestoreRow;
    const g = await groupsOf(tx, [step("P"), step("W", "S"), step("Q")], entries);
    expect(g[0]).toBe(g[1]);
    expect(g[2]).not.toBe(g[0]);
    // W with no step in this restore (withdrawn long before), not made by it either: it joins
    // nothing; made by it already (a re-entry), it joins as before.
    const wFirst = [entries[1], entries[0], entries[2]] as DeletionEntry[];
    expect(await groupsOf(tx, [step("P"), step("Q")], wFirst)).toEqual([1, 2]);
    expect(await groupsOf(tx, [step("P"), step("Q")], wFirst, new Set(["W"]))).toEqual([0, 2]);
  });
});
