// When an open Artifact page evaluates again (./artifact-refresh.ts; 13-web-viewer/02-sessions
// §3.1): which entries concern it, and the timing of the one evaluation they ask for, on fake
// timers.

import type { ActivityEntry } from "@fluxvita/saveslot-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { concernsArtifact, type RefreshOutcome, RefreshScheduler } from "./artifact-refresh.ts";

const SLOT = `sl_${"3".repeat(16)}`;
const OTHER = `sl_${"4".repeat(16)}`;
const T_A = `t_${"a".repeat(16)}`;
const T_B = `t_${"b".repeat(16)}`;

let seq = 100;
const entry = (
  kind: ActivityEntry["kind"],
  tables: string[] = [],
  slot: string | null = SLOT,
): ActivityEntry =>
  ({
    seq: ++seq,
    at: "2026-12-22T10:00:00.000Z",
    slot_id: slot,
    actor: { id: "c_x", kind: "connection" },
    kind,
    event_type: `${kind}.head`,
    tables: tables.map((table_id) => ({ table_id })),
  }) as unknown as ActivityEntry;

describe("concernsArtifact", () => {
  it("a write or resolve of the slot concerns it when its tables meet the evaluation's, by ID", () => {
    expect(concernsArtifact(entry("write", [T_A]), SLOT, [T_A])).toBe(true);
    expect(concernsArtifact(entry("resolve", [T_B, T_A]), SLOT, [T_A])).toBe(true);
    expect(concernsArtifact(entry("write", [T_B]), SLOT, [T_A])).toBe(false);
    expect(concernsArtifact(entry("resolve", []), SLOT, [T_A])).toBe(false);
  });

  it("with no tables from the evaluation (absent or empty), every write and resolve of the slot", () => {
    for (const tables of [undefined, []]) {
      expect(concernsArtifact(entry("write", [T_B]), SLOT, tables)).toBe(true);
      expect(concernsArtifact(entry("resolve", []), SLOT, tables)).toBe(true);
      expect(concernsArtifact(entry("write", [T_B], OTHER), SLOT, tables)).toBe(false);
      expect(concernsArtifact(entry("principal", [], null), SLOT, tables)).toBe(false);
    }
  });

  it("a schema change, slot or deletion entry of the slot always; of another slot never", () => {
    for (const kind of ["schema_change", "slot", "deletion"] as const) {
      expect(concernsArtifact(entry(kind), SLOT, [T_A])).toBe(true);
      expect(concernsArtifact(entry(kind, [T_A], OTHER), SLOT, [T_A])).toBe(false);
    }
    expect(concernsArtifact(entry("write", [T_A], OTHER), SLOT, [T_A])).toBe(false);
    expect(concernsArtifact(entry("tenant", [], null), SLOT, [T_A])).toBe(false);
  });
});

describe("RefreshScheduler", () => {
  let outcomes: RefreshOutcome[];
  let calls: number[];
  let t0: number;
  /** Each evaluation resolves with the next outcome given, "done" when none is left. */
  let evaluate: () => Promise<RefreshOutcome>;
  let release: (() => void) | undefined;
  let holdNext = false;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T10:00:00.000Z"));
    t0 = Date.now();
    outcomes = [];
    calls = [];
    holdNext = false;
    evaluate = () => {
      calls.push(Date.now() - t0);
      const out = outcomes.shift() ?? { kind: "done" };
      if (!holdNext) return Promise.resolve(out);
      holdNext = false;
      return new Promise((r) => {
        release = () => r(out);
      });
    };
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A page opened at t0 whose evaluation read T_A, in the foreground. */
  const opened = (tables: string[] | undefined = [T_A]) => {
    const s = new RefreshScheduler({ evaluate: () => evaluate() });
    s.setTarget(SLOT, tables);
    s.evaluated(Date.now());
    s.setActive(true);
    return s;
  };

  it("joins the entries of 2 seconds after the first into one evaluation", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(1_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(900);
    s.offer([entry("resolve", [T_A])]);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([62_000]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toEqual([62_000]);
    expect(s.pending).toBe(false);
  });

  it("a write to a table only the next evaluation reads, arrived while it was made, is not lost", async () => {
    const s = opened([T_A]);
    await vi.advanceTimersByTimeAsync(60_000);
    // In that evaluation: arrived before it was sent.
    s.offer([entry("write", [T_B])]);
    await vi.advanceTimersByTimeAsync(1_000);
    const sent = Date.now();
    await vi.advanceTimersByTimeAsync(500);
    s.evaluated(sent);
    s.setTarget(SLOT, [T_A, T_B]);
    expect(s.pending).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);
    s.setTarget(SLOT, [T_A]);
    const again = Date.now();
    await vi.advanceTimersByTimeAsync(500);
    s.offer([entry("write", [T_B])]);
    expect(s.pending).toBe(false);
    s.evaluated(again);
    s.setTarget(SLOT, [T_A, T_B]);
    expect(s.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual([151_500]);
  });

  it("less than 30 seconds after the last evaluation, evaluates at the 30 seconds' mark", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(5_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([30_000]);
  });

  it("an evaluation by hand counts: entries before it are in it, the 30 seconds run from it", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(40_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(1_000);
    s.evaluated(Date.now());
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual([]);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([71_000]);
  });

  it("refused with min_interval, evaluates once after retry_after, with the entries that came meanwhile", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    outcomes.push({ kind: "limited", retryAfter: 12 });
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual([62_000]);
    expect(s.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(5_000);
    s.offer([entry("write", [T_A])]);
    s.offer([entry("schema_change")]);
    await vi.advanceTimersByTimeAsync(6_999);
    expect(calls).toEqual([62_000]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([62_000, 74_000]);
    expect(s.pending).toBe(false);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toEqual([62_000, 74_000]);
  });

  it("refused, but another evaluation sent meanwhile has the entries: none is made for them", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    outcomes.push({ kind: "limited", retryAfter: 1 });
    holdNext = true;
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual([62_000]);
    s.evaluated(Date.now());
    release?.();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toEqual([62_000]);
    // The next entry waits 30 seconds from that evaluation, not from the one before it.
    s.evaluated(Date.now());
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toEqual([62_000]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([62_000, 692_000]);
  });

  it("entries that arrive while an evaluation is in flight make one more, 30 seconds after it", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    holdNext = true;
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual([62_000]);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(3_000);
    release?.();
    await vi.advanceTimersByTimeAsync(26_999);
    expect(calls).toEqual([62_000]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([62_000, 92_000]);
  });

  it("does not evaluate for entries that do not concern it", async () => {
    const s = opened([T_A]);
    await vi.advanceTimersByTimeAsync(60_000);
    s.offer([entry("write", [T_B]), entry("write", [T_A], OTHER), entry("principal", [], null)]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toEqual([]);
    expect(s.pending).toBe(false);
  });

  it("with an evaluation that gave no tables, any write of the slot", async () => {
    const s = opened([]);
    await vi.advanceTimersByTimeAsync(60_000);
    s.offer([entry("write", [T_B])]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual([62_000]);
  });

  it("a schema change, slot or deletion entry with no tables", async () => {
    for (const kind of ["schema_change", "slot", "deletion"] as const) {
      calls = [];
      t0 = Date.now();
      const s = opened([T_A]);
      await vi.advanceTimersByTimeAsync(60_000);
      s.offer([entry(kind)]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(calls, kind).toEqual([62_000]);
      s.dispose();
    }
  });

  it("entries before the slot is known are judged once it is", async () => {
    const s = new RefreshScheduler({ evaluate: () => evaluate() });
    s.setActive(true);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(1_000);
    s.setTarget(SLOT, [T_A]);
    // The opening evaluation was sent before the entry arrived: the entry still waits.
    s.evaluated(t0);
    expect(s.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(28_999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([30_000]);
  });

  it("a restore or import (resync) evaluates, under the same rules", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(10_000);
    s.resync();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([30_000]);
  });

  it("in the background only gathers; back in the foreground one evaluation for all of it", async () => {
    const s = opened();
    s.setActive(false);
    await vi.advanceTimersByTimeAsync(60_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(60_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual([]);
    s.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([180_000]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toEqual([180_000]);
  });

  it("back in the foreground with nothing gathered, evaluates nothing", async () => {
    const s = opened();
    s.setActive(false);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    s.offer([entry("write", [T_B])]);
    s.setActive(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(calls).toEqual([]);
  });

  it("checks once an hour in the foreground", async () => {
    opened();
    await vi.advanceTimersByTimeAsync(3_600_000 - 1);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([3_600_000]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls).toEqual([3_600_000, 7_200_000]);
  });

  it("skips the hourly check in the background; back after more than an hour, checks once", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    s.setActive(false);
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(calls).toEqual([]);
    s.setActive(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([10 * 60_000 + 2 * 3_600_000]);
    await vi.advanceTimersByTimeAsync(3_600_000 - 1);
    expect(calls).toHaveLength(1);
  });

  it("keeps its entries however many evaluations in a row are not made", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    outcomes.push(
      { kind: "failed" },
      { kind: "failed" },
      { kind: "limited", retryAfter: 5 },
      { kind: "limited", retryAfter: 1 },
      { kind: "failed" },
    );
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(600_000);
    // Failed: 30 seconds later. Refused: after `retry_after`, 30 seconds from the last sent.
    expect(calls).toEqual([62_000, 92_000, 122_000, 127_000, 128_000, 158_000]);
    expect(s.pending).toBe(false);
  });

  it("an entry that arrives after an evaluation was sent is not in it, whoever made it", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(5_000);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(5_000);
    const sentAt = Date.now();
    await vi.advanceTimersByTimeAsync(500);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(500);
    s.evaluated(sentAt);
    expect(s.pending).toBe(true);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toEqual([40_000]);
  });

  it("the page's own evaluation failed: made 30 seconds after it, though no entry came", async () => {
    const s = new RefreshScheduler({ evaluate: () => evaluate() });
    s.setTarget(SLOT, undefined);
    s.setActive(true);
    s.failed(Date.now());
    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual([30_000]);
    expect(s.pending).toBe(false);
  });

  it("a failed evaluation keeps its entries for a later one; stop ends the scheduling", async () => {
    const s = opened();
    await vi.advanceTimersByTimeAsync(60_000);
    outcomes.push({ kind: "failed" }, { kind: "stop" });
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual([62_000]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toEqual([62_000, 92_000]);
    s.offer([entry("write", [T_A])]);
    await vi.advanceTimersByTimeAsync(4 * 3_600_000);
    expect(calls).toEqual([62_000, 92_000]);
  });
});
