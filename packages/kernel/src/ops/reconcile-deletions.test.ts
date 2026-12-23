// The reconciliation table of 03-deletion.md, written out cell by cell (not derived from the
// function's own structure): 5 registry states × 4 log states = 20 cells, and the cells the "absent
// at restore" mark decides (03-deletion «Absent at restore»).

import { describe, expect, it } from "vitest";
import type { DeletionEntry, DeletionEntryState } from "../store/anchor.ts";
import {
  type LogDeletionState,
  type ReconcileStep,
  reconcileDeletions,
  reconcileStep,
} from "./reconcile-deletions.ts";

const none: ReconcileStep = { kind: "none" };
const set = (to: "pending" | "cancelled" | "executed"): ReconcileStep => ({
  kind: "set_state",
  to,
});
const add = (state: "pending" | "cancelled" | "executed"): ReconcileStep => ({
  kind: "add",
  state,
});
const remove: ReconcileStep = { kind: "remove" };
const impossible: ReconcileStep = { kind: "impossible" };

// Columns: log pending, cancelled, executed, none.
const TABLE: Record<string, [ReconcileStep, ReconcileStep, ReconcileStep, ReconcileStep]> = {
  intent: [set("pending"), set("cancelled"), set("executed"), remove],
  pending: [none, set("cancelled"), set("executed"), impossible],
  cancelled: [impossible, none, impossible, impossible],
  executed: [impossible, impossible, none, impossible],
  absent: [add("pending"), add("cancelled"), add("executed"), none],
};
const LOG: LogDeletionState[] = ["pending", "cancelled", "executed", "none"];

describe("reconcileStep: the table of the spec", () => {
  for (const [registry, row] of Object.entries(TABLE)) {
    LOG.forEach((log, i) => {
      it(`${registry} × log ${log}`, () => {
        expect(reconcileStep(registry as never, log)).toEqual(row[i]);
      });
    });
  }

  it("never leaves a cancelled deletion to be added as pending (the user's cancel is kept)", () => {
    expect(reconcileStep("absent", "cancelled")).toEqual(add("cancelled"));
  });
});

// With the mark checked (the entry has it, the log has the restore it names): only
// `cancelled` / `executed` × none change, to nothing to do.
const CHECKED: Record<string, [ReconcileStep, ReconcileStep, ReconcileStep, ReconcileStep]> = {
  ...TABLE,
  cancelled: [impossible, none, impossible, none],
  executed: [impossible, impossible, none, none],
};

describe("reconcileStep: checked at a restore the log still has", () => {
  for (const [registry, row] of Object.entries(CHECKED)) {
    LOG.forEach((log, i) => {
      it(`${registry} × log ${log}`, () => {
        expect(reconcileStep(registry as never, log, true)).toEqual(row[i]);
      });
    });
  }
});

const entry = (n: number, state: DeletionEntryState): DeletionEntry => ({
  deletion: `pi_${String(n).padStart(26, "0")}`,
  kind: "privacy",
  state,
  dueAt: "2026-11-21T00:00:00.000Z",
  confirmedSeq: n,
  sources: [],
  positions: [],
});
const id = (n: number) => entry(n, "pending").deletion;
const marked = (n: number, state: DeletionEntryState, count: number): DeletionEntry => ({
  ...entry(n, state),
  absentAtRestore: count,
});
const NO_RESTORES: ReadonlySet<number> = new Set();

describe("reconcileDeletions", () => {
  it("agreeing registry and log: nothing to do", () => {
    const p = reconcileDeletions(
      [entry(1, "pending"), entry(2, "cancelled"), entry(3, "executed")],
      [
        { deletion: id(1), state: "pending" },
        { deletion: id(2), state: "cancelled" },
        { deletion: id(3), state: "executed" },
      ],
      NO_RESTORES,
    );
    expect(p).toEqual({ actions: [], needsRestore: false });
  });

  it("corrects each deletion on its own, in deletion order", () => {
    const p = reconcileDeletions(
      [entry(3, "intent"), entry(1, "intent"), entry(2, "pending")],
      [
        { deletion: id(2), state: "executed" },
        { deletion: id(1), state: "pending" },
        { deletion: id(4), state: "cancelled" },
      ],
      NO_RESTORES,
    );
    expect(p.needsRestore).toBe(false);
    expect(p.actions).toEqual([
      { deletion: id(1), step: set("pending") },
      { deletion: id(2), step: set("executed") },
      { deletion: id(3), step: remove },
      { deletion: id(4), step: add("cancelled") },
    ]);
  });

  it("an impossible combination anywhere: restore, with no other action", () => {
    const p = reconcileDeletions(
      [entry(1, "intent"), entry(2, "pending")],
      [{ deletion: id(1), state: "pending" }],
      NO_RESTORES,
    );
    expect(p).toEqual({ actions: [], needsRestore: true });
  });

  it("an empty registry and an empty log: nothing", () => {
    expect(reconcileDeletions([], [], NO_RESTORES)).toEqual({ actions: [], needsRestore: false });
  });

  it("marked at a restore the log has: executed and cancelled with nothing in the log are quiet", () => {
    const p = reconcileDeletions(
      [marked(1, "executed", 2), marked(2, "cancelled", 2), entry(3, "pending")],
      [{ deletion: id(3), state: "pending" }],
      new Set([1, 2]),
    );
    expect(p).toEqual({ actions: [], needsRestore: false });
  });

  it("a whole slot's entry marked executed, its tombstone not in the log: restore, though the log has the restore", () => {
    const whole = (state: DeletionEntryState): DeletionEntry => ({
      ...marked(1, state, 2),
      kind: "slot",
      slotId: `sl_${"1".repeat(26)}`,
      deletions: [],
    });
    const plan = (e: DeletionEntry, log: "executed" | undefined) =>
      reconcileDeletions(
        [e],
        log === undefined ? [] : [{ deletion: id(1), state: log, slotId: `sl_${"1".repeat(26)}` }],
        new Set([1, 2]),
      );
    expect(plan(whole("executed"), undefined)).toEqual({ actions: [], needsRestore: true });
    expect(plan(whole("executed"), "executed")).toEqual({ actions: [], needsRestore: false });
    expect(plan(whole("cancelled"), undefined)).toEqual({ actions: [], needsRestore: false });
    // Withdrawn since: only the tombstone made up in the log without its slot stands beside it.
    expect(plan(whole("cancelled"), "executed")).toEqual({ actions: [], needsRestore: true });
    const madeUp = (e: DeletionEntry, counts: number[]) =>
      reconcileDeletions(
        [e],
        [{ deletion: id(1), state: "executed", madeUpAbsent: true }],
        new Set(counts),
      ).needsRestore;
    expect(madeUp(whole("cancelled"), [2])).toBe(false);
    expect(madeUp(marked(1, "cancelled", 2), [2])).toBe(false);
    expect(madeUp(whole("cancelled"), [1])).toBe(true);
    expect(madeUp(entry(1, "cancelled"), [2])).toBe(true);
    // Another deletion's tombstone of the same slot stands for it; another slot's does not.
    const beside = (slotId: string) =>
      reconcileDeletions(
        [whole("executed"), { ...whole("cancelled"), deletion: id(2) }],
        [{ deletion: id(2), state: "executed", slotId, madeUpAbsent: true }],
        new Set([2]),
      ).needsRestore;
    expect(beside(`sl_${"1".repeat(26)}`)).toBe(false);
    expect(beside(`sl_${"2".repeat(26)}`)).toBe(true);
  });

  it("marked at a restore the log does not have (it went back to before it): restore", () => {
    for (const state of ["executed", "cancelled"] as const) {
      expect(reconcileDeletions([marked(1, state, 2)], [], new Set([1]))).toEqual({
        actions: [],
        needsRestore: true,
      });
    }
  });

  it("without the mark, the log's restore events do not make it consistent", () => {
    for (const state of ["executed", "cancelled"] as const) {
      expect(reconcileDeletions([entry(1, state)], [], new Set([1, 2]))).toEqual({
        actions: [],
        needsRestore: true,
      });
    }
  });

  it("a mark does not excuse a log that holds the deletion, nor a marked pending entry with nothing in the log", () => {
    expect(
      reconcileDeletions(
        [marked(1, "executed", 1)],
        [{ deletion: id(1), state: "pending" }],
        new Set([1]),
      ).needsRestore,
    ).toBe(true);
    expect(
      reconcileDeletions(
        [marked(1, "cancelled", 1)],
        [{ deletion: id(1), state: "executed" }],
        new Set([1]),
      ).needsRestore,
    ).toBe(true);
    expect(reconcileDeletions([marked(1, "pending", 1)], [], new Set([1])).needsRestore).toBe(true);
  });
});
