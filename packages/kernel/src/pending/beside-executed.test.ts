// What a deletion carried out clears that a cancellation beside it can do without: each kind of
// block by itself, one it does not know refused (../store-pglite/src/cancel-beside-executed.test.ts
// has the histories). Fictional content.

import { type EventType, VOCABULARY } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { StoredEvent } from "../log/row-events.ts";
import { unreadBeside } from "./beside-executed.ts";

const event = (type: string, seq: number, op: number, blocks: Record<string, unknown>) =>
  ({ header: { type, seq, op }, blocks }) as unknown as StoredEvent;

/** One write, its head and an event of every other type the row may have. */
const WRITE = { target: { cause: "request", op_index: 0 } };
const row = (write: Record<string, unknown> = WRITE) => [
  event("write.head", 10, 10, {}),
  event("write.base", 11, 10, write),
  event("item.created", 12, 10, { target: { item: "i", origin_event: 11, unit: ["f1"] } }),
  event("item.merged", 13, 10, { target: { item: "i", origin_event: 11 } }),
  event("item.refreshed", 14, 10, { target: { item: "i" } }),
  event("item.resolved", 15, 15, { target: { item: "i", decision: "keep_effective" } }),
  event("deletion.confirmed", 16, 16, {}),
  event("deletion.cancelled", 17, 17, {}),
];
const cleared = (seq: number, path: string, events = row()) =>
  unreadBeside(events, { sources: new Set([1]), blocks: new Set([`${seq} ${path}`]) });

describe("a block a deletion carried out cleared", () => {
  it("every kind of data block the format has is judged, and the loss told of the rest", () => {
    const at = new Map(row().map((e) => [e.header.type, e.header.seq as number]));
    const told: Record<string, unknown> = {};
    for (const [type, seq] of at)
      for (const x of VOCABULARY[type as EventType] as readonly { path: string; kind: string }[]) {
        if (x.kind !== "data") continue;
        const path = x.path.replaceAll("<field>", "f1").replaceAll("<n>", "0");
        const lost = cleared(seq, path);
        if (lost !== undefined) told[`${type} ${x.path}`] = lost;
      }
    expect(told).toEqual({
      "write.head ops/<n>/valid": "interval",
      "item.created candidates/<n>": "candidate",
      "item.created matched/<n>": "unknown",
      "item.merged candidates/<n>": "candidate",
      "item.refreshed candidates/<n>": "candidate",
      "item.refreshed matched/<n>": "unknown",
    });
  });

  it.each([
    ["a write", 11, "written/f1/0"],
    ["a head", 10, "ops/0/written"],
    ["an item", 12, "written/0"],
    ["a decision", 15, "written"],
    ["a deletion", 16, "written/0"],
    ["an event that is none of the row's", 9, "written/0"],
  ] as const)("one of %s that is not known: refused", (_, seq, path) => {
    expect(cleared(seq, path)).toBe("unknown");
  });

  it("the content of a write goes with its source; of one that stays it is a loss", () => {
    expect(cleared(11, "fields/f1/0")).toBeUndefined();
    const undo = { ...WRITE, revert: { before_op: 5, items: [] } };
    expect(cleared(11, "fields/f1/0", row(undo))).toBe("content");
    expect(cleared(11, "span/f1/0", row(undo))).toBeUndefined();
  });

  it("nothing of a confirmed write, or of a confirmed undo, can be done without", () => {
    for (const write of [
      { target: { cause: "resolve", item: "i" } },
      { target: { cause: "resolve", item: "i" }, revert: { before_op: 5, items: [] } },
      { target: { cause: "resolve", item: "i" }, valid_sources: [1] },
    ]) {
      expect(cleared(11, "fields/f1/0", row(write))).toBe("content");
      expect(cleared(11, "span/f1/0", row(write))).toBe("interval");
    }
  });

  it("the interval asked for goes with the write where its source is deleted", () => {
    expect(cleared(10, "ops/0/valid", row({ ...WRITE, valid_sources: [1] }))).toBeUndefined();
    expect(cleared(10, "ops/0/valid", row({ ...WRITE, valid_sources: [2] }))).toBe("interval");
    expect(cleared(10, "ops/1/valid")).toBeUndefined();
  });
});
