// The entry blocks an item uses now (`entryBlocksInUse`), which a cancellation restoring the item
// checks against the other pending deletions' lists, and gives again when one is listed
// (09-event-format «item.refreshed» `entries_restored`). Hand-written item events; fictional IDs.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { EVENT, STATE } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import type { ItemsResult } from "../judge/fates.ts";
import { emptyState, judgeOp } from "../judge/judge.ts";
import { shape, toInput } from "../judge/scenarios.fixture.ts";
import type { StoredEvent } from "../write/record.ts";
import { cancellationItemEventsOf, entryBlocksInUse, itemsFromLog } from "./deletion-items.ts";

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

  it("its interval and proposed values: of the last event giving them, the latter not by a merge", () => {
    const more = [
      ev(16, "item.created", ITEM, ["current/0", "proposed/0", "scope_valid"]),
      ev(20, "item.merged", ITEM, ["scope_valid"]),
    ];
    expect(entryBlocksInUse(ITEM, more, new Set()).sort()).toEqual(
      ["16 current/0", "16 proposed/0", "20 scope_valid"].sort(),
    );
    const refreshed = [...more, ev(22, "item.refreshed", ITEM, ["current/0"])];
    expect(entryBlocksInUse(ITEM, refreshed, new Set())).toEqual(["22 current/0"]);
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

// A cancellation whose item layer would open an item (a write awaiting after it, with no item of
// that kind to go back to). Refused, unless the deletion cancelled is the last one to change the
// row (`lastOnRow`): the state after is then the one it was confirmed on; and each member is a write
// the log has awaiting in no item (`orphans`: a deletion that turned the candidates of one conflict
// item awaiting opened an item for another write only). Nothing is opened then (03-deletion
// «Cancelling a deletion and the grace period»).
describe("a cancellation whose item layer opens an item", () => {
  const layer: ItemsResult = {
    fates: new Map([
      ["41/f2", { kind: "succeeded", item: ITEM, succeeds: ITEM, as: "awaiting" }],
    ]) as never,
    superseded: [],
    restored: [],
    refreshed: [],
    opened: [
      {
        succeeds: ITEM,
        kind: "awaiting",
        unit: { fields: ["f2" as never] },
        reason: "conflict_cleared_by_deletion",
        members: ["41/f2"],
      },
    ],
    unheld: [],
  };
  const input = (lastOnRow: boolean, orphans: readonly string[] = ["41/f2"]) => ({
    slot: "sl_home",
    events: [],
    items: new Map(),
    layer,
    before: emptyState(shape(STATE)),
    after: emptyState(shape(STATE)),
    self: 30 as Seq,
    cancelled: 28,
    opOf: (seq: Seq) => seq as number,
    lastOnRow,
    orphans: new Set(orphans),
  });
  const refused = expect.objectContaining({
    code: "internal",
    detail: expect.objectContaining({
      reason: "not_implemented",
      kind: "cancellation_opens_item",
      items: [ITEM],
    }),
  });

  it("the last deletion on the row, its member left in no item by the log: not refused, nothing opened, no item event", () => {
    expect(cancellationItemEventsOf(input(true))).toEqual({
      events: [],
      superseded: [],
      restored: [],
    });
  });

  it("another pending deletion after it on the row: refused, cancellation_opens_item", () => {
    expect(() => cancellationItemEventsOf(input(false))).toThrow(refused);
  });

  it("the last deletion on the row, its member not one the log left in no item: refused, cancellation_opens_item", () => {
    expect(() => cancellationItemEventsOf(input(true, []))).toThrow(refused);
    expect(() => cancellationItemEventsOf(input(true, ["41/f3"]))).toThrow(refused);
  });
});

// Another pending deletion can list an entry of a closed item that says the same on the state
// after: it restated what the entry rests on, without changing what the entry says. Carried out, it
// clears the block, so an item put back must not rest on it.
describe("an item put back, or open all along, whose entries say what they said", () => {
  const table = shape(EVENT);
  const write = (op: number, seen: number, value: string) => ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value, sources: [`S${op}`] } },
  });
  let after = emptyState(table);
  for (const op of [write(10, 0, "1"), write(20, 10, "2"), write(30, 10, "3")])
    after = judgeOp(after, toInput(op as never)).state;
  const put = (given: readonly StoredEvent[], listed: readonly string[]) =>
    cancellationItemEventsOf({
      slot: "sl_home",
      events: given,
      items: itemsFromLog(given, after).items,
      layer: {
        fates: new Map(),
        superseded: [],
        restored: given.some((e) => e.header.type === "item.superseded") ? [ITEM] : [],
        refreshed: [],
        opened: [],
        unheld: [],
      },
      before: after,
      after,
      self: 60 as Seq,
      cancelled: 40,
      opOf: (seq: Seq) => seq as number,
      listed: new Set(listed),
    }).events;
  const created: StoredEvent = {
    header: { type: "item.created", seq: 32 as Seq, op: 30 as never },
    blocks: {
      target: { item: ITEM, type: "conflict", unit: ["f2"], origin_event: 31 },
      "candidates/0": { event: 31, items: [{ field: "f2", k: 0, value: "3" }], deps: [] },
    },
  };
  // The item with its contents as the state after gives them, then superseded by the deletion.
  const [first] = put([created], []);
  const given: StoredEvent[] = [
    created,
    {
      header: { type: "item.refreshed", seq: 35 as Seq, op: 35 as never },
      blocks: (first as { blocks: StoredEvent["blocks"] }).blocks,
    },
    {
      header: { type: "item.superseded", seq: 41 as Seq, op: 40 as never },
      blocks: { target: { item: ITEM, reason: "deleted", by_event: 40 } },
    },
  ];
  const at = itemsFromLog(given, after).items.get(ITEM)?.candidateAt.get(0);

  it("none listed: nothing is given again", () => {
    expect(put(given, [])).toEqual([]);
  });

  it("another item's entry listed: nothing is given again", () => {
    expect(put(given, ["17 previous/0"])).toEqual([]);
  });

  it("an entry of a group listed: the groups are given again, the candidate is not", () => {
    const path = Object.keys((first as { blocks: object }).blocks).find((p) =>
      /^(current|previous|impact)\/0$/.test(p),
    );
    const [e, ...more] = put(given, [`35 ${path}`]);
    expect(more).toEqual([]);
    expect(e?.blocks).toMatchObject({ target: { item: ITEM, cause: "entries_restored" } });
    expect(e?.blocks).toHaveProperty([path as string]);
    expect(e?.blocks).not.toHaveProperty(["candidates/0"]);
  });

  it("its candidate listed: given again by its index", () => {
    const [e] = put(given, [`${at} candidates/0`]);
    expect(e?.blocks).toMatchObject({
      target: { item: ITEM, cause: "entries_restored" },
      "candidates/0": { event: 31 },
    });
    expect(e?.blocks["target"]).not.toHaveProperty("restored_candidates");
  });

  // The same item, never superseded.
  const open = given.slice(0, 2);

  it("open all along, none listed: nothing is given again", () => {
    expect(put(open, [])).toEqual([]);
  });

  it("open all along, its candidate listed: given again by its index", () => {
    const [e, ...more] = put(open, [`${at} candidates/0`]);
    expect(more).toEqual([]);
    expect(e?.blocks).toMatchObject({
      target: { item: ITEM, cause: "entries_restored" },
      "candidates/0": { event: 31 },
    });
  });

  it("open all along, its candidate last given with another value: given again as it is", () => {
    const other = open.map((e) =>
      e.header.seq !== at
        ? e
        : {
            ...e,
            blocks: {
              ...e.blocks,
              "candidates/0": { event: 31, items: [{ field: "f2", k: 0, value: "9" }], deps: [] },
            },
          },
    );
    const [e] = put(other, []);
    expect(e?.blocks["candidates/0"]).toMatchObject({ items: [{ value: "3" }] });
  });
});
