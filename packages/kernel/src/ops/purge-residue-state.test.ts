// The residue of one privacy deletion, as the place `residue` of its states (04-contract-types
// §4.8 `DeletionState`; 02-architecture §7 «物理删除按时执行»): listed only while there is residue,
// from the execution until the clean-up after it is done.

import type { Instant } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { residueStateOf } from "./purge-residue.ts";

const EXECUTED = "2026-12-06T08:00:00.000Z" as Instant;
const NEXT = "2026-12-06T08:01:00.000Z" as Instant;
const executed = { seq: 40, at: EXECUTED };
const notDone = {
  fromSeq: 38,
  upTo: 40,
  why: "snapshot_timeout" as const,
  holders: [],
  at: EXECUTED,
  nextAt: NEXT,
  delayMs: 60_000,
};

describe("residueStateOf", () => {
  it("not executed yet: not listed (there is no residue before the physical erasure)", () => {
    expect(residueStateOf({ executed: null, progress: 0 })).toBeUndefined();
  });

  it("cleaned up, the progress past its tombstone: not listed, there is no residue left", () => {
    for (const progress of [40, 41]) {
      expect(residueStateOf({ executed, progress })).toBeUndefined();
    }
    // Even where a grant is missing now: what was cleaned up before is gone.
    expect(
      residueStateOf({
        executed,
        progress: 40,
        residueMode: { inPlace: false, missing: ["pg_maintain"] },
      }),
    ).toBeUndefined();
  });

  it("executed, not cleaned up yet: retained since the execution", () => {
    expect(residueStateOf({ executed, progress: 39 })).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
    });
  });

  it("a clean-up not done for its tombstone: overdue, due at the next try", () => {
    expect(residueStateOf({ executed, progress: 37, notDone })).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
      due: NEXT,
      overdue: true,
    });
    // One planned only up to an earlier tombstone, or from a later one, is not for this one.
    for (const other of [
      { ...notDone, upTo: 39 },
      { ...notDone, fromSeq: 41, upTo: 45 },
    ]) {
      expect(residueStateOf({ executed, progress: 37, notDone: other })).toEqual({
        place: "residue",
        state: "retained",
        since: EXECUTED,
      });
    }
  });

  it("not in place on this store: retained since the execution with what is missing, and no due", () => {
    expect(
      residueStateOf({
        executed,
        progress: 0,
        residueMode: { inPlace: false, missing: ["pg_maintain", "wal_recycle"] },
      }),
    ).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
      missing: ["pg_maintain", "wal_recycle"],
    });
    // Refused at a clean-up (the store said nothing at its open): the same, from the refusal.
    expect(
      residueStateOf({
        executed,
        progress: 0,
        notDone: {
          fromSeq: 40,
          upTo: 40,
          why: "purge_permission",
          step: "grants",
          missing: ["pg_checkpoint"],
          at: EXECUTED,
          nextAt: null,
          delayMs: null,
        },
      }),
    ).toEqual({ place: "residue", state: "retained", since: EXECUTED, missing: ["pg_checkpoint"] });
  });
});
