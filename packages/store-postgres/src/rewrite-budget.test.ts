// The bound on what the residue clean-up rewrites on one cell (02-architecture §7).

import { describe, expect, it } from "vitest";
import { CELL_PAUSE_MS, RewriteBudget } from "./rewrite-budget.ts";

const MB = 1024 * 1024;
const at = () => {
  let t = 1_000;
  return { now: () => t, pass: (ms: number) => (t += ms) };
};
/** The last checkpoint began at `redo`, the log is at `now`, in MB. */
const log = (redo: number, now: number) =>
  ({ by: "log", redo: BigInt(redo) * BigInt(MB), now: BigInt(now) * BigInt(MB) }) as const;
const count = (done: number) => ({ by: "count", done, everyMs: 300_000 }) as const;

describe("the budget of rewriting", () => {
  it("one tenant's tables past the limit: too large, whatever the checkpoints", () => {
    const b = new RewriteBudget();
    expect(b.room(64 * MB, log(0, 0))).toBeUndefined();
    for (const read of [log(0, 0), count(9), { by: "nothing" } as const])
      expect(b.room(64 * MB + 1, read)).toEqual({
        why: "rewrite_too_large",
        bytes: 64 * MB + 1,
        limitBytes: 64 * MB,
      });
  });

  it("by the log: added up until a checkpoint began after the last rewrite, whoever else writes", () => {
    const b = new RewriteBudget();
    // Others' writes do not count.
    expect(b.room(58 * MB, log(0, 5000))).toBeUndefined();
    b.rewrote(58 * MB, log(0, 5116));
    expect(b.room(6 * MB, log(0, 5200))).toBeUndefined();
    expect(b.room(7 * MB, log(5115, 9000))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(58 * MB, log(5116, 9000))).toBeUndefined();
    // Its end not read (the connection gone): the position first read after stands for it.
    b.rewrote(58 * MB);
    expect(b.room(58 * MB, log(9500, 9600))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(58 * MB, log(9599, 9900))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(58 * MB, log(9600, 9900))).toBeUndefined();
  });

  it("by the count: added up until two more are done, or one and time for another", () => {
    const { now, pass } = at();
    const b = new RewriteBudget(undefined, now);
    expect(b.room(40 * MB, count(5))).toBeUndefined();
    b.rewrote(40 * MB, count(5));
    expect(b.room(24 * MB, count(5))).toBeUndefined();
    expect(b.room(25 * MB, count(5))).toMatchObject({ why: "checkpoint_awaited" });
    // It may have begun before the rewrite ended.
    expect(b.room(25 * MB, count(6))).toMatchObject({ why: "checkpoint_awaited" });
    pass(600_000);
    expect(b.room(25 * MB, count(6))).toBeUndefined();
    b.rewrote(60 * MB);
    expect(b.room(25 * MB, count(6))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(25 * MB, count(8))).toBeUndefined();
  });

  it("by the count: one that began again is counted from there", () => {
    const { now, pass } = at();
    const b = new RewriteBudget(undefined, now);
    b.rewrote(60 * MB, count(700));
    pass(600_000);
    // The count's start is no checkpoint, whatever time has passed.
    expect(b.room(25 * MB, count(1))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(25 * MB, count(2))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(25 * MB, count(3))).toBeUndefined();
  });

  it("the log's position is the last rewrite's, also of one that adds nothing to the sum", () => {
    const b = new RewriteBudget();
    b.rewrote(60 * MB, log(0, 120));
    b.rewrote(0, log(0, 130));
    expect(b.room(25 * MB, log(125, 140))).toMatchObject({ why: "checkpoint_awaited" });
    expect(b.room(25 * MB, log(130, 140))).toBeUndefined();
    b.rewrote(39 * MB, log(130, 200));
    expect(b.room(25 * MB, log(130, 200))).toBeUndefined();
    expect(b.room(26 * MB, log(130, 200))).toMatchObject({ why: "checkpoint_awaited" });
  });

  it("neither to be read: added up for as long as the process runs", () => {
    const { now, pass } = at();
    const b = new RewriteBudget(undefined, now);
    b.rewrote(40 * MB);
    pass(30 * 86_400_000);
    expect(b.room(24 * MB, { by: "nothing" })).toBeUndefined();
    expect(b.room(25 * MB, { by: "nothing" })).toMatchObject({ why: "checkpoint_unreadable" });
  });

  it("a limit of the operator's own; 0: nothing", () => {
    const b = new RewriteBudget(500 * MB);
    expect(b.room(400 * MB, log(0, 0))).toBeUndefined();
    b.rewrote(400 * MB, log(0, 800));
    expect(b.room(101 * MB, log(0, 800))).toMatchObject({ why: "checkpoint_awaited" });
    expect(new RewriteBudget(0).room(8192, log(0, 0))).toMatchObject({ why: "rewrite_too_large" });
  });

  it("paused for a day", () => {
    const { now, pass } = at();
    const b = new RewriteBudget(undefined, now);
    expect(b.pausedMs()).toBe(0);
    b.pause();
    pass(CELL_PAUSE_MS - 1);
    expect(b.pausedMs()).toBe(1);
    pass(1);
    expect(b.pausedMs()).toBe(0);
  });
});
