// The count of a call's write transactions (./commit-count.ts): what committed, what is in doubt,
// each call apart from another.

import { describe, expect, it } from "vitest";
import {
  committedNothing,
  countedCommit,
  inCommitCount,
  markCommitInDoubt,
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
    expect(seen).toEqual({ committed: 1, unknown: false });

    for (const code of ["commit_unknown", "worker_failed"]) {
      const doubt = await inCommitCount(async (c) => {
        await countedCommit(Promise.reject(failure(code))).catch(() => {});
        return { ...c };
      });
      expect(doubt, code).toEqual({ committed: 0, unknown: true });
      // Raised over another error, the store's code as its cause.
      const under = await inCommitCount(async (c) => {
        await countedCommit(Promise.reject(failure("wrapped", failure(code)))).catch(() => {});
        return { ...c };
      });
      expect(under, code).toEqual({ committed: 0, unknown: true });
    }
  });

  it("an error a store marked as failing at COMMIT is in doubt, whatever its code", async () => {
    const seen = await inCommitCount(async (c) => {
      const e = markCommitInDoubt(failure("query_failed"));
      await countedCommit(Promise.reject(e)).catch(() => {});
      return { ...c };
    });
    expect(seen).toEqual({ committed: 0, unknown: true });
  });

  it("a write outside the count is not the call's; a write outside the store puts it in doubt", async () => {
    const seen = await inCommitCount(async (c) => {
      await uncounted(() => countedCommit(Promise.resolve(1)));
      await uncounted(() => countedCommit(Promise.reject(failure("commit_unknown")))).catch(
        () => {},
      );
      return { ...c };
    });
    expect(seen).toEqual({ committed: 0, unknown: false });
    const outside = await inCommitCount(async (c) => {
      noteOutsideWrite();
      return { ...c };
    });
    expect(outside).toEqual({ committed: 0, unknown: true });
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
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const a = inCommitCount(async (c) => {
      await gate;
      await countedCommit(Promise.resolve(1));
      return { ...c };
    });
    const b = inCommitCount(async (c) => {
      release();
      return { ...c };
    });
    expect(await b).toEqual({ committed: 0, unknown: false });
    expect(await a).toEqual({ committed: 1, unknown: false });
  });

  it("changed nothing only with none committed and none in doubt", () => {
    expect(committedNothing({ committed: 0, unknown: false })).toBe(true);
    expect(committedNothing({ committed: 1, unknown: false })).toBe(false);
    expect(committedNothing({ committed: 0, unknown: true })).toBe(false);
  });
});
