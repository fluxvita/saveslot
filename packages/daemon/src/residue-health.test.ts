// The residue clean-up not done, as `saveslot status` and `saveslot doctor` say it from the
// service's `/health` (06-cli §4.1; 02-architecture §7 «Physical erasure on time»: a reminder, not a failure).

import { describe, expect, it } from "vitest";
import { residueFinding } from "./doctor.ts";
import { residueHealth } from "./service.ts";
import { residueLine, TEXTS } from "./texts.ts";

const HELD = {
  from: 42,
  why: "snapshot_timeout",
  at: "2026-12-05T08:00:00.000Z",
  next_at: "2026-12-05T08:01:00.000Z",
  holders: [
    { kind: "session", database: "tn_other", pid: 4242 },
    { kind: "slot", name: "cdc" },
  ],
};
const FAILED = {
  from: 42,
  why: "failed",
  at: "2026-12-05T08:00:00.000Z",
  next_at: "2026-12-05T08:02:00.000Z",
};
const LOCK = {
  from: 42,
  why: "lock_timeout",
  at: "2026-12-05T08:00:00.000Z",
  next_at: "2026-12-05T08:01:00.000Z",
  step: "rewrite",
};
const MISSING = {
  from: 42,
  why: "purge_permission",
  at: "2026-12-05T08:00:00.000Z",
  missing: ["pg_maintain", "wal_recycle"],
};

describe("the residue clean-up not done", () => {
  it("in one line: from which tombstone, why, what held it, when it is tried again", () => {
    expect(residueLine(HELD)).toBe(
      "clean-up not done since tombstone 42 (snapshot_timeout, 2026-12-05T08:00:00.000Z); held by session tn_other pid 4242; slot (no database) cdc; tried again at 2026-12-05T08:01:00.000Z",
    );
    expect(residueLine(MISSING)).toBe(
      "clean-up not done since tombstone 42 (purge_permission, 2026-12-05T08:00:00.000Z); missing pg_maintain, wal_recycle: not done in place until supplied",
    );
    expect(residueLine(LOCK)).toBe(
      "clean-up not done since tombstone 42 (lock_timeout, 2026-12-05T08:00:00.000Z); lock wait ran out at rewrite; tried again at 2026-12-05T08:01:00.000Z",
    );
    expect(residueLine({ ...MISSING, missing: ["pg_checkpoint"], left: ["write_ahead_log"] })).toBe(
      "clean-up not done since tombstone 42 (purge_permission, 2026-12-05T08:00:00.000Z); missing pg_checkpoint: not wholly done in place until supplied; the tenant's own database is cleaned up, the server's write-ahead log is not",
    );
    expect(residueLine({ ...LOCK, why: "disk_full" })).toBe(
      "clean-up not done since tombstone 42 (disk_full, 2026-12-05T08:00:00.000Z); no room on the disk at rewrite; tried again at 2026-12-05T08:01:00.000Z",
    );
    expect(residueLine({ ...LOCK, why: "rewrite_cut_off" })).toBe(
      "clean-up not done since tombstone 42 (rewrite_cut_off, 2026-12-05T08:00:00.000Z); connection lost at rewrite; tried again at 2026-12-05T08:01:00.000Z",
    );
    // A run that failed: no "not done", the service log named, and the next try.
    expect(residueLine(FAILED)).toBe(
      "clean-up failed since tombstone 42 (2026-12-05T08:00:00.000Z; residue_cleanup_failed in the service log); tried again at 2026-12-05T08:02:00.000Z",
    );
  });

  it("doctor: a reminder, not a failure; nothing while it is done", () => {
    expect(residueFinding(HELD)).toEqual({
      verdict: "remind",
      item: "residue",
      says: residueLine(HELD),
    });
    expect(residueFinding(undefined)).toBeUndefined();
  });

  it("status: a line of its own, only while it is not done", () => {
    const base = {
      state: "ready",
      reason: undefined,
      upgrade: undefined,
      version: "1.0.0",
      mine: "1.0.0",
      pid: 7,
      since: "2026-12-05T07:00:00.000Z",
      home: "/h",
      data: "/d",
      socket: "/s",
      pending: 0,
      lock: true,
      behindMs: undefined,
      logEnd: undefined,
    };
    expect(TEXTS.status({ ...base, residue: MISSING })).toContain(
      `  residue   ${residueLine(MISSING)}`,
    );
    expect(TEXTS.status(base)).not.toContain("residue");
  });
});

describe("the runner's last clean-up not done, as /health gives it", () => {
  it("not done (a wait held): from, why, when, the next try and the holders, as the line reads them", () => {
    expect(
      residueHealth({
        fromSeq: 42,
        upTo: 45,
        why: "snapshot_timeout",
        holders: [
          { kind: "session", database: "tn_other", pid: 4242 },
          { kind: "slot", name: "cdc" },
        ],
        at: "2026-12-05T08:00:00.000Z",
        nextAt: "2026-12-05T08:01:00.000Z",
        delayMs: 60_000,
      }),
    ).toEqual(HELD);
  });

  it("not done for a lock wait that ran out: the step whose statement it was", () => {
    expect(
      residueHealth({
        fromSeq: 42,
        upTo: 45,
        why: "lock_timeout",
        step: "rewrite",
        at: "2026-12-05T08:00:00.000Z",
        nextAt: "2026-12-05T08:01:00.000Z",
        delayMs: 60_000,
      }),
    ).toEqual(LOCK);
  });

  it.each(["disk_full", "rewrite_cut_off"] as const)("%s: the step it ended", (why) => {
    const at = "2026-12-05T08:00:00.000Z";
    const nextAt = "2026-12-06T08:00:00.000Z";
    expect(
      residueHealth({
        fromSeq: 42,
        upTo: 45,
        why,
        step: "rewrite",
        at,
        nextAt,
        delayMs: 86_400_000,
      }),
    ).toEqual({ from: 42, why, at, next_at: nextAt, step: "rewrite" });
  });

  it("not done for a missing grant: what is missing, no next try", () => {
    expect(
      residueHealth({
        fromSeq: 42,
        upTo: 42,
        why: "purge_permission",
        step: "grants",
        missing: ["pg_maintain", "wal_recycle"],
        at: "2026-12-05T08:00:00.000Z",
        nextAt: null,
        delayMs: null,
      }),
    ).toEqual(MISSING);
  });

  it("failed: from, when and the next try only", () => {
    expect(
      residueHealth({
        why: "failed",
        fromSeq: 42,
        at: "2026-12-05T08:00:00.000Z",
        nextAt: "2026-12-05T08:02:00.000Z",
        delayMs: 120_000,
      }),
    ).toEqual(FAILED);
  });
});
