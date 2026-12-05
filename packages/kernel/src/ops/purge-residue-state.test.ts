// The residue of one privacy deletion, as the place `residue` of its states (04-contract-types
// §4.8 `DeletionState`; 02-architecture §7 «物理删除按时执行»).

import type { Instant } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { residueStateOf } from "./purge-residue.ts";

const CONFIRMED = "2026-12-05T08:00:00.000Z" as Instant;
const DUE = "2026-12-06T08:00:00.000Z" as Instant;
const base = { confirmedAt: CONFIRMED, dueAt: DUE };

describe("residueStateOf", () => {
  it("confirmed, not yet executed: retained since the confirmation, due at the expiry", () => {
    expect(residueStateOf({ ...base, tombstoneSeq: null, progress: 0 })).toEqual({
      place: "residue",
      state: "retained",
      since: CONFIRMED,
      due: DUE,
    });
  });

  it("executed, the progress past its tombstone: expired, with no since", () => {
    for (const progress of [40, 41]) {
      expect(residueStateOf({ ...base, tombstoneSeq: 40, progress })).toEqual({
        place: "residue",
        state: "expired",
      });
    }
  });

  it("executed, not cleaned up yet: retained and due; overdue once a clean-up not done covers it", () => {
    expect(residueStateOf({ ...base, tombstoneSeq: 40, progress: 39 })).toEqual({
      place: "residue",
      state: "retained",
      since: CONFIRMED,
      due: DUE,
    });
    const notDone = {
      fromSeq: 38,
      upTo: 40,
      why: "snapshot_timeout" as const,
      holders: [],
      at: DUE,
      nextAt: DUE,
      delayMs: 60_000,
    };
    expect(residueStateOf({ ...base, tombstoneSeq: 40, progress: 37, notDone })).toEqual({
      place: "residue",
      state: "retained",
      since: CONFIRMED,
      due: DUE,
      overdue: true,
    });
    // A clean-up not done planned only up to an earlier tombstone does not cover this one.
    expect(
      residueStateOf({
        ...base,
        tombstoneSeq: 40,
        progress: 37,
        notDone: { ...notDone, upTo: 39 },
      }),
    ).not.toHaveProperty("overdue");
    // A clean-up not done from a later tombstone does not cover this one.
    expect(
      residueStateOf({
        ...base,
        tombstoneSeq: 40,
        progress: 39,
        notDone: { ...notDone, fromSeq: 41 },
      }),
    ).not.toHaveProperty("overdue");
  });

  it("not in place on this store: retained with what is missing, and no due, before or after the execution", () => {
    const residueMode = {
      inPlace: false as const,
      missing: ["pg_maintain", "wal_recycle"] as const,
    };
    for (const tombstoneSeq of [null, 40]) {
      expect(residueStateOf({ ...base, tombstoneSeq, progress: 0, residueMode })).toEqual({
        place: "residue",
        state: "retained",
        since: CONFIRMED,
        missing: ["pg_maintain", "wal_recycle"],
      });
    }
    // Refused at a clean-up (the store said nothing at its open): the same, from the refusal.
    expect(
      residueStateOf({
        ...base,
        tombstoneSeq: 40,
        progress: 0,
        notDone: {
          fromSeq: 40,
          upTo: 40,
          why: "purge_permission",
          step: "grants",
          missing: ["pg_checkpoint"],
          at: DUE,
          nextAt: null,
          delayMs: null,
        },
      }),
    ).toEqual({
      place: "residue",
      state: "retained",
      since: CONFIRMED,
      missing: ["pg_checkpoint"],
    });
  });
});
