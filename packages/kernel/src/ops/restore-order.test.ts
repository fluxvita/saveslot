// The orders the restore's trial run tries past the registry's (`searchOrder`; 07-scope-v1
// «Execution and restore in this version»): the confirmations in the registry's order, a
// withdrawal before the confirmation of a later deletion of any of the same source data, the
// tombstones after every confirmation and withdrawal; a refusal ruling out every order with the
// same steps up to it; at most `ORDERS_TRIED` orders. A trial stands in for step 4. Fictional IDs.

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

/** Steps by name and kind, each deleting `sources`; the entries they read their sources from. */
function stepsOf(xs: readonly (readonly [string, Kind, readonly number[]])[]) {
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

const permutations = (n: number): number[][] =>
  n === 0
    ? [[]]
    : permutations(n - 1).flatMap((p) =>
        Array.from({ length: n }, (_, i) => [...p.slice(0, i), n - 1, ...p.slice(i)]),
      );

describe("the orders a restore tries past the registry's", () => {
  // A withdrawn (src 1), B confirmed again (src 1, after A in the registry), C withdrawn (src 2),
  // T a tombstone, E confirmed again (src 3).
  const five = stepsOf([
    ["A", "cancel", [1]],
    ["B", "confirm", [1]],
    ["C", "cancel", [2]],
    ["T", "tombstone", [4]],
    ["E", "confirm", [3]],
  ]);
  const registry = [0, 1, 2, 3, 4];

  it("every order the three rules allow, and no other, when every one is refused at its last step", async () => {
    const tried: string[] = [];
    const r = await searchOrder(five.steps, five.entries, registry, async (o) => {
      tried.push(five.name(o));
      return { at: o.length - 1 };
    });
    expect(r).toEqual({ tried: tried.length, bound: false });
    const allowed = permutations(5)
      .filter((o) => {
        const at = (n: string) => o.findIndex((i) => five.name([i]) === n);
        return (
          at("B") < at("E") && // confirmations in the registry's order
          at("A") < at("B") && // A's withdrawal before B's confirmation of the same source
          at("T") === 4 // the tombstone after every confirmation and withdrawal
        );
      })
      .map(five.name);
    expect([...tried].sort()).toEqual([...allowed].sort());
    // Depth first, each step's next in the registry's order.
    expect(tried).toEqual(["A B C E T", "A B E C T", "A C B E T", "C A B E T"]);
  });

  it("the first order accepted, the real run's", async () => {
    const tried: string[] = [];
    const r = await searchOrder(five.steps, five.entries, registry, async (o) => {
      tried.push(five.name(o));
      return five.name(o) === "A C B E T" ? undefined : { at: o.length - 1 };
    });
    expect(r).toEqual({ order: [0, 2, 1, 4, 3], tried: 3, bound: false });
    expect(tried).toEqual(["A B C E T", "A B E C T", "A C B E T"]);
  });

  it("a refusal rules out every order with the same steps up to the refused one, the registry's included", async () => {
    const tried: string[] = [];
    // The registry's order refused at its first step (A first); every order with C first refused
    // at C.
    const r = await searchOrder(five.steps, five.entries, [0], async (o) => {
      tried.push(five.name(o));
      return { at: five.name(o).startsWith("C") ? 0 : o.length - 1 };
    });
    expect(tried).toEqual(["C A B E T"]);
    expect(r).toEqual({ tried: 1, bound: false });
  });

  it("an erasure keeps the registry's order among the confirmations, as a confirmation does", async () => {
    const two = stepsOf([
      ["D1", "erase", [1]],
      ["D2", "erase", [2]],
    ]);
    const tried: string[] = [];
    const r = await searchOrder(two.steps, two.entries, [0, 1], async (o) => {
      tried.push(two.name(o));
      return { at: 1 };
    });
    expect(tried).toEqual([]);
    expect(r).toEqual({ tried: 0, bound: false });
  });

  it(`at most ${ORDERS_TRIED} orders past the registry's`, async () => {
    const many = stepsOf(Array.from({ length: 6 }, (_, i) => [`W${i}`, "cancel", [i]] as const));
    let tried = 0;
    const r = await searchOrder(many.steps, many.entries, [0, 1, 2, 3, 4, 5], async (o) => {
      tried++;
      return { at: o.length - 1 };
    });
    expect(tried).toBe(ORDERS_TRIED);
    expect(r).toEqual({ tried: ORDERS_TRIED, bound: true });
  });
});
