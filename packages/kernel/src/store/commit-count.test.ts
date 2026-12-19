// The count of a call's write transactions (./commit-count.ts): what committed, what is in doubt,
// each call apart from another.

import { describe, expect, it } from "vitest";
import {
  committedNothing,
  countedCommit,
  inCommitCount,
  markCommitInDoubt,
  markReadsNotWritten,
  noteOutsideWrite,
  uncounted,
} from "./commit-count.ts";

const failure = (code: string, cause?: unknown) =>
  Object.assign(new Error(code), { code }, cause === undefined ? {} : { cause });

describe("a call's write transactions", () => {
  it("one that commits counts; one that rolls back does not; one in doubt marks the call", async () => {
    const seen = await inCommitCount(async (c) => {
      await countedCommit(Promise.resolve("ok"));
      // Rolled back: an error of its own, a statement that failed, the connection gone before COMMIT.
      for (const code of ["boom", "transaction_failed", "connection_lost", "42501"])
        await countedCommit(Promise.reject(failure(code))).catch(() => {});
      return { ...c };
    });
    expect(seen).toEqual({ committed: 1, unknown: false, inFlight: 0 });

    for (const code of ["commit_unknown", "worker_failed"]) {
      const doubt = await inCommitCount(async (c) => {
        await countedCommit(Promise.reject(failure(code))).catch(() => {});
        return { ...c };
      });
      expect(doubt, code).toEqual({ committed: 0, unknown: true, inFlight: 0 });
      // Raised over another error, the store's code as its cause.
      const under = await inCommitCount(async (c) => {
        await countedCommit(Promise.reject(failure("wrapped", failure(code)))).catch(() => {});
        return { ...c };
      });
      expect(under, code).toEqual({ committed: 0, unknown: true, inFlight: 0 });
    }
  });

  it("an error a store marked as failing at COMMIT is in doubt, whatever its code", async () => {
    const seen = await inCommitCount(async (c) => {
      const e = markCommitInDoubt(failure("query_failed"));
      await countedCommit(Promise.reject(e)).catch(() => {});
      return { ...c };
    });
    expect(seen).toEqual({ committed: 0, unknown: true, inFlight: 0 });
  });

  it("a write outside the count is not the call's; a write outside the store puts it in doubt", async () => {
    const seen = await inCommitCount(async (c) => {
      await uncounted(() => countedCommit(Promise.resolve(1)));
      await uncounted(() => countedCommit(Promise.reject(failure("commit_unknown")))).catch(
        () => {},
      );
      return { ...c };
    });
    expect(seen).toEqual({ committed: 0, unknown: false, inFlight: 0 });
    const outside = await inCommitCount(async (c) => {
      noteOutsideWrite();
      return { ...c };
    });
    expect(outside).toEqual({ committed: 0, unknown: true, inFlight: 0 });
    // Outside any call: nothing to note.
    expect(() => noteOutsideWrite()).not.toThrow();
  });

  it("passes the outcome on as it was", async () => {
    await inCommitCount(async () => {
      expect(await countedCommit(Promise.resolve(7))).toBe(7);
      const e = failure("boom");
      await expect(countedCommit(Promise.reject(e))).rejects.toBe(e);
    });
  });

  it("is counted only within a call, and each call apart", async () => {
    // Outside any call: not counted, nothing thrown.
    expect(await countedCommit(Promise.resolve(1))).toBe(1);
    // The first call commits before the second reads its count: one count shared would show it.
    let committed: () => void = () => {};
    const firstCommitted = new Promise<void>((r) => {
      committed = r;
    });
    const a = inCommitCount(async (c) => {
      await countedCommit(Promise.resolve(1));
      committed();
      return { ...c };
    });
    const b = inCommitCount(async (c) => {
      await firstCommitted;
      return { ...c };
    });
    expect(await b).toEqual({ committed: 0, unknown: false, inFlight: 0 });
    expect(await a).toEqual({ committed: 1, unknown: false, inFlight: 0 });
  });

  it("a write still in flight: not changed nothing, until it settles", async () => {
    await inCommitCount(async (c) => {
      let roll: (e: unknown) => void = () => {};
      const write = countedCommit(
        new Promise<void>((_, reject) => {
          roll = reject;
        }),
      ).catch(() => {});
      expect(c.inFlight).toBe(1);
      expect(committedNothing(c)).toBe(false);
      roll(failure("boom"));
      await write;
      expect(committedNothing(c)).toBe(true);
    });
  });

  it("a count does not nest in another", async () => {
    await inCommitCount(async () => {
      await expect(inCommitCount(async () => 1)).rejects.toThrow("does not nest");
    });
  });

  it("changed nothing only with none committed, none in doubt and none in flight", () => {
    expect(committedNothing({ committed: 0, unknown: false, inFlight: 0 })).toBe(true);
    expect(committedNothing({ committed: 1, unknown: false, inFlight: 0 })).toBe(false);
    expect(committedNothing({ committed: 0, unknown: true, inFlight: 0 })).toBe(false);
    expect(committedNothing({ committed: 0, unknown: false, inFlight: 1 })).toBe(false);
  });
});

describe("a store's write failing on the reads it keeps, ahead of the transaction asked for", () => {
  it("is not in doubt, whatever its code: that transaction was never opened", async () => {
    for (const code of ["worker_failed", "commit_unknown"]) {
      const count = await inCommitCount(async (c) => {
        const failing = Promise.reject(
          markReadsNotWritten(Object.assign(new Error("the reads were not written"), { code })),
        );
        await countedCommit(failing).catch(() => {});
        return { ...c };
      });
      expect(count).toEqual({ committed: 0, unknown: false, inFlight: 0 });
    }
    // Unmarked, the same failure is in doubt.
    const unmarked = await inCommitCount(async (c) => {
      await countedCommit(
        Promise.reject(Object.assign(new Error("gone"), { code: "worker_failed" })),
      ).catch(() => {});
      return { ...c };
    });
    expect(unmarked.unknown).toBe(true);
  });
});
