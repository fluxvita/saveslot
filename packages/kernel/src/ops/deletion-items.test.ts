// The entry blocks an item uses now (`entryBlocksInUse`): what a cancellation restoring the item
// checks against the other pending deletions' lists (07-scope «Cancellations in this
// version»: `items_restored`). Hand-written item events; fictional IDs.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { StoredEvent } from "../write/record.ts";
import { cancellationItemEventsOf, entryBlocksInUse } from "./deletion-items.ts";

const ITEM = `pi_${"1".repeat(16)}`;
const OTHER = `pi_${"2".repeat(16)}`;
const ev = (seq: number, type: string, item: string, paths: readonly string[]): StoredEvent => ({
  header: { type, seq: seq as Seq, op: seq as never },
  blocks: Object.fromEntries([["target", { item }], ...paths.map((p) => [p, {}])]),
});

// The conflict item of a history with a later merge and a refresh dropping candidate 0: the
// candidate blocks of its creation and its merge, by index; its previous values, current values and
// impact, each group as the last event giving it gave it (the refresh gives no previous value).
const events = [
  ev(16, "item.created", ITEM, [
    "candidates/0",
    "current/0",
    "impact/0",
    "previous/0",
    "scope_valid",
  ]),
  ev(17, "item.created", OTHER, ["candidates/0", "previous/0"]),
  ev(20, "item.merged", ITEM, ["candidates/1", "current/0", "impact/0", "previous/0"]),
  ev(22, "item.refreshed", ITEM, ["current/0", "current/1", "impact/0"]),
  ev(24, "item.superseded", ITEM, []),
];

describe("the entry blocks an item uses now", () => {
  it("candidates by index as last given; previous, current and impact as the last event giving them", () => {
    expect(entryBlocksInUse(ITEM, events, new Set()).sort()).toEqual(
      ["16 candidates/0", "20 candidates/1", "22 current/0", "22 current/1", "22 impact/0"].sort(),
    );
  });

  it("a group given smaller by a later event: the blocks it no longer gives are not in use", () => {
    const smaller = [
      ev(16, "item.created", ITEM, ["candidates/0", "current/0", "current/1", "previous/0"]),
      ev(22, "item.refreshed", ITEM, ["current/0"]),
    ];
    const inUse = entryBlocksInUse(ITEM, smaller, new Set());
    expect(inUse).toContain("22 current/0");
    expect(inUse).not.toContain("16 current/1");
    // The refresh gave no previous value: that group is empty now.
    expect(inUse).not.toContain("16 previous/0");
  });

  it("not a candidate a refresh dropped", () => {
    expect(entryBlocksInUse(ITEM, events, new Set([0]))).not.toContain("16 candidates/0");
    expect(entryBlocksInUse(ITEM, events, new Set([0]))).toContain("20 candidates/1");
  });

  it("not another item's, nor blocks that are no entry", () => {
    const all = entryBlocksInUse(ITEM, events, new Set());
    expect(all.some((b) => b.startsWith("17 "))).toBe(false);
    expect(all.some((b) => b.endsWith("scope_valid"))).toBe(false);
  });
});

describe("a cancellation that would open an item: refused, each original item named once", () => {
  it("two successors of one original item, one for each write: the original item listed once", () => {
    const opened = [10, 20].map((event) => ({
      succeeds: "pi_aaaaaaaaaaaaaaaa",
      kind: "awaiting",
      unit: { fields: ["f2"] },
      reason: "conflict_cleared_by_deletion",
      members: [`${event}/f2`],
    }));
    let thrown: unknown;
    try {
      cancellationItemEventsOf({ layer: { opened } } as never);
    } catch (e) {
      thrown = e;
    }
    expect((thrown as { detail?: Record<string, unknown> }).detail).toMatchObject({
      reason: "not_implemented",
      kind: "cancellation_opens_item",
      items: ["pi_aaaaaaaaaaaaaaaa"],
    });
  });
});
