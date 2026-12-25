// One evaluation a browser for pages showing the same (./evaluation-share.ts): which parameters are
// the same, and which page evaluates. Several pages in a real browser are in
// ./activity-hub.browser.test.ts.

import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { describe, expect, it, vi } from "vitest";
import type { ChannelLike, LocksLike } from "./activity-hub.ts";
import { MIN_INTERVAL_MS } from "./artifact-refresh.ts";
import { EvaluationShare, HOLD_MS, paramsKey } from "./evaluation-share.ts";

const spec = {
  params: {
    period: { kind: "date_range", label: "Period", default: "this_month" },
    kind: { kind: "choice", label: "Kind", default: "all", options: [] },
  },
};

describe("paramsKey", () => {
  it("a default given, one left out and any key order are alike", () => {
    const key = paramsKey(spec, undefined);
    expect(paramsKey(spec, {})).toBe(key);
    expect(paramsKey(spec, { kind: "all", period: { preset: "this_month" } })).toBe(key);
    expect(paramsKey({ params: { kind: spec.params.kind, period: spec.params.period } }, {})).toBe(
      key,
    );
  });

  it("another value, preset or range is another key", () => {
    const keys = [
      paramsKey(spec, undefined),
      paramsKey(spec, { kind: "a" }),
      paramsKey(spec, { period: { preset: "last_month" } }),
      paramsKey(spec, { period: { from: "2026-12-01", to: "2026-12-02" } }),
      paramsKey(spec, { period: { from: "2026-12-01", to: "2026-12-03" } }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(paramsKey({}, undefined)).toBe("[]");
  });
});

const USER = `u_${"1".repeat(26)}`;
const channel = (): ChannelLike => ({ onmessage: null, postMessage() {}, close() {} });

/** Web Locks that grant a name to one holder, asked with `ifAvailable` only. */
function fakeLocks(): LocksLike {
  const held = new Set<string>();
  return {
    async request(name, _options, callback) {
      if (held.has(name)) return callback(null);
      held.add(name);
      try {
        await callback({});
      } finally {
        held.delete(name);
      }
    },
  };
}

describe("EvaluationShare.exclusive", () => {
  it("one page evaluates; another asking meanwhile gets undefined, other parameters go on", async () => {
    const locks = fakeLocks();
    const a = new EvaluationShare({ identity: USER, locks, channel }, () => {});
    const b = new EvaluationShare({ identity: USER, locks, channel }, () => {});
    let finish = (_: string) => {};
    const first = a.exclusive("ar_1", "p", () => new Promise<string>((r) => (finish = r)));
    expect(await b.exclusive("ar_1", "p", async () => "b")).toBeUndefined();
    expect(await b.exclusive("ar_1", "q", async () => "b")).toBe("b");
    expect(await b.exclusive("ar_2", "p", async () => "b")).toBe("b");
    finish("a");
    expect(await first).toBe("a");
    // The lock is freed just after the result is given.
    await new Promise((r) => setTimeout(r, 0));
    expect(await b.exclusive("ar_1", "p", async () => "b")).toBe("b");
  });

  it("keeps the lock while the result it sent may be on its way; not when none was sent", async () => {
    vi.useFakeTimers();
    try {
      const locks = fakeLocks();
      const a = new EvaluationShare({ identity: USER, locks, channel }, () => {});
      const b = new EvaluationShare({ identity: USER, locks, channel }, () => {});
      const evaluation = {} as ArtifactEvaluation;
      const made = async (params: string): Promise<unknown> => {
        a.publish({ artifact: "ar_1", params, startedAt: 0, evaluation });
        return "a";
      };
      // The page that evaluated goes on at once; another's turn comes before it hears the result.
      expect(await a.exclusive("ar_1", "p", () => made("p"))).toBe("a");
      await vi.advanceTimersByTimeAsync(0);
      expect(await b.exclusive("ar_1", "p", async () => "b")).toBeUndefined();
      await vi.advanceTimersByTimeAsync(HOLD_MS - 1);
      expect(await b.exclusive("ar_1", "p", async () => "b")).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(await b.exclusive("ar_1", "p", async () => "b")).toBe("b");
      // Long before the next evaluation can be due.
      expect(HOLD_MS).toBeLessThan(MIN_INTERVAL_MS / 2);

      // A refusal told, a result sent for other parameters, or none: nothing to wait for.
      for (const other of [
        async (): Promise<unknown> => a.publish({ artifact: "ar_1", params: "q", limitedUntil: 1 }),
        () => made("another"),
        async (): Promise<unknown> => undefined,
      ]) {
        await a.exclusive("ar_1", "q", other);
        await vi.advanceTimersByTimeAsync(0);
        expect(await b.exclusive("ar_1", "q", async () => "b")).toBe("b");
        await vi.advanceTimersByTimeAsync(0);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("pages of two users are apart: another lock, and another channel", async () => {
    const locks = fakeLocks();
    const opened: string[] = [];
    const named = (name: string) => {
      opened.push(name);
      return channel();
    };
    const a = new EvaluationShare({ identity: USER, locks, channel: named }, () => {});
    const b = new EvaluationShare({ identity: "u_other", locks, channel: named }, () => {});
    expect(new Set(opened).size).toBe(2);
    let finish = () => {};
    const first = a.exclusive("ar_1", "p", () => new Promise<void>((r) => (finish = r)));
    expect(await b.exclusive("ar_1", "p", async () => "b")).toBe("b");
    finish();
    await first;
  });

  it("a failure is the caller's, and frees the lock", async () => {
    const share = new EvaluationShare({ identity: USER, locks: fakeLocks(), channel }, () => {});
    await expect(
      share.exclusive("ar_1", "p", () => Promise.reject(new Error("no"))),
    ).rejects.toThrow("no");
    expect(await share.exclusive("ar_1", "p", async () => 1)).toBe(1);
  });

  it("without locks or a channel, or with the lock refused, each page evaluates once", async () => {
    const refusing: LocksLike = {
      request: () => Promise.reject(new DOMException("denied", "SecurityError")),
    };
    for (const o of [{}, { locks: fakeLocks() }, { channel }, { locks: refusing, channel }]) {
      let runs = 0;
      const share = new EvaluationShare({ identity: USER, ...o }, () => {});
      expect(await share.exclusive("ar_1", "p", async () => ++runs)).toBe(1);
      expect(runs).toBe(1);
    }
  });
});
