// The residue of one privacy deletion, as the place `residue` of its states (04-contract-types
// §4.8 `DeletionState`; 02-architecture §7 «Physical erasure on time»): listed only while there is residue
// (from the execution until the clean-up after it is done), and from the confirmation where the
// store cannot clean up in place.

import type { Instant } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { residueStateOf } from "./purge-residue.ts";

const EXECUTED = "2026-12-06T08:00:00.000Z" as Instant;
const NEXT = "2026-12-06T08:01:00.000Z" as Instant;
const CONFIRMED = "2026-12-05T08:00:00.000Z" as Instant;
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
  it("a store that cleans up in place, not executed yet: not listed (no residue before the physical erasure)", () => {
    expect(residueStateOf({ confirmedAt: CONFIRMED, executed: null, progress: 0 })).toBeUndefined();
  });

  it("cleaned up, the progress past its tombstone: not listed, there is no residue left", () => {
    for (const progress of [40, 41]) {
      expect(residueStateOf({ confirmedAt: CONFIRMED, executed, progress })).toBeUndefined();
    }
    // Even where a grant is missing now: what was cleaned up before is gone.
    expect(
      residueStateOf({
        confirmedAt: CONFIRMED,
        executed,
        progress: 40,
        residueMode: { inPlace: false, missing: ["pg_maintain"] },
      }),
    ).toBeUndefined();
  });

  it("executed, not cleaned up yet: retained since the execution", () => {
    expect(residueStateOf({ confirmedAt: CONFIRMED, executed, progress: 39 })).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
    });
  });

  it("the steps on the tenant's own database done after its tombstone: `left` beside `missing`, or beside the next try; not before", () => {
    const left = ["write_ahead_log"];
    const base = { confirmedAt: CONFIRMED, executed, progress: 37 };
    const missing = ["pg_checkpoint"] as const;
    const notInPlace = { ...base, residueMode: { inPlace: false, missing } as const };
    const was = residueStateOf(notInPlace);
    expect(residueStateOf({ ...notInPlace, onDatabase: 39 })).toEqual(was);
    expect(residueStateOf({ ...notInPlace, onDatabase: 40 })).toEqual({ ...was, left });
    // Not executed yet: nothing of it was done.
    expect(residueStateOf({ ...notInPlace, executed: null, onDatabase: 40 })).toEqual(was);
    expect(residueStateOf({ ...base, onDatabase: 40, notDone })).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
      due: NEXT,
      overdue: true,
      left,
    });
    // Found missing after the opening, a wait not come through: no `due`.
    expect(residueStateOf({ ...base, notDone: { ...notDone, missing } })).toEqual({
      place: "residue",
      state: "retained",
      since: EXECUTED,
      missing,
    });
  });

  it("a clean-up not done for its tombstone: overdue, due at the next try", () => {
    expect(residueStateOf({ confirmedAt: CONFIRMED, executed, progress: 37, notDone })).toEqual({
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
      expect(
        residueStateOf({ confirmedAt: CONFIRMED, executed, progress: 37, notDone: other }),
      ).toEqual({
        place: "residue",
        state: "retained",
        since: EXECUTED,
      });
    }
  });

  it("not in place on this store: listed from the confirmation, executed or not, with what is missing and no due", () => {
    for (const e of [null, executed]) {
      expect(
        residueStateOf({
          confirmedAt: CONFIRMED,
          executed: e,
          progress: 0,
          residueMode: { inPlace: false, missing: ["pg_maintain", "wal_recycle"] },
        }),
      ).toEqual({
        place: "residue",
        state: "retained",
        since: CONFIRMED,
        missing: ["pg_maintain", "wal_recycle"],
      });
    }
    // Refused at a clean-up (the store said nothing at its open): listed from the execution, with
    // what the refusal names.
    expect(
      residueStateOf({
        confirmedAt: CONFIRMED,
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
    // Refused during the run, at a step: the same, with the grant that step needs.
    expect(
      residueStateOf({
        confirmedAt: CONFIRMED,
        executed,
        progress: 0,
        notDone: {
          fromSeq: 40,
          upTo: 40,
          why: "purge_permission",
          step: "analyze",
          missing: ["pg_maintain"],
          at: EXECUTED,
          nextAt: null,
          delayMs: null,
        },
      }),
    ).toEqual({ place: "residue", state: "retained", since: EXECUTED, missing: ["pg_maintain"] });
  });
});
