// The browser's one long poll of `activity` (./activity-hub.ts; 13-web-viewer/02-sessions §3.1):
// its answers (has_more, 410, 401, 429, errors) against a controlled source, and the pages of one
// browser sharing it through fakes of Web Locks and BroadcastChannel (the takeover in a real
// browser is ./activity-hub.browser.test.ts). Then the hub over the client and the mock's long
// poll.

import type {
  ActivityEntry,
  ActivityFeedResult,
  ActivityPosition,
} from "@fluxvita/saveslot-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ActivityHub,
  type ActivitySource,
  type ChannelLike,
  type HubListener,
  type LocksLike,
} from "./activity-hub.ts";
import { WebClient, WebError } from "./client.ts";
import {
  appendMockActivity,
  createMockStore,
  handleMock,
  type MockScenario,
  restoreMockActivity,
} from "./mock/handler.ts";

const SLOT = `sl_${"3".repeat(16)}`;
const USER = `u_${"1".repeat(26)}`;
const OTHER_USER = `u_${"2".repeat(26)}`;
const pos = (seq: number, restore_count = 0): ActivityPosition => ({ seq, restore_count });
const entry = (seq: number): ActivityEntry =>
  ({
    seq,
    at: "2026-12-22T10:00:00.000Z",
    slot_id: SLOT,
    actor: { id: "c_x", kind: "connection" },
    kind: "write",
    event_type: "write.head",
    tables: [],
  }) as unknown as ActivityEntry;
const page = (
  next: number,
  entries: ActivityEntry[] = [],
  has_more = false,
): ActivityFeedResult => ({
  mode: "feed",
  restore_count: 0,
  head_seq: next,
  entries,
  next_position: pos(next),
  has_more,
});
const webError = (status: number, code: string, more: Record<string, unknown> = {}) =>
  new WebError(status, { error: { code, message: code, ...more } });

interface Call {
  readonly after: ActivityPosition | "end";
  readonly wait_ms: number | undefined;
  readonly at: number;
  answer(r: ActivityFeedResult): void;
  fail(e: unknown): void;
}

/** A source whose calls the test answers one by one. */
function controlled() {
  const calls: Call[] = [];
  const source: ActivitySource = {
    getActivity(q) {
      return new Promise((resolve, reject) => {
        q.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
        calls.push({
          after: q.after,
          wait_ms: q.wait_ms,
          at: Date.now(),
          answer: resolve,
          fail: reject,
        });
      });
    },
  };
  return { source, calls };
}

/** What a listener heard. */
function recorder() {
  const heard: string[] = [];
  const listener: HubListener = {
    entries: (es) => heard.push(`entries ${es.map((e) => e.seq).join(",")}`),
    resync: () => heard.push("resync"),
    unauthorized: (login, reason) => heard.push(`unauthorized ${login ?? ""} ${reason ?? ""}`),
  };
  return { heard, listener };
}

/** The Web Locks and BroadcastChannel of one browser, for several hubs (its pages). */
function fakeBrowser() {
  const holders = new Set<string>();
  const queue: Array<{ name: string; grant: () => void }> = [];
  const next = (name: string) => {
    const i = queue.findIndex((q) => q.name === name);
    if (i >= 0 && !holders.has(name)) queue.splice(i, 1)[0]?.grant();
  };
  const locks: LocksLike = {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const run = () => {
          holders.add(name);
          const free = () => {
            holders.delete(name);
            next(name);
          };
          void Promise.resolve(callback({})).then(
            (v) => {
              free();
              resolve(v);
            },
            (e) => {
              free();
              reject(e);
            },
          );
        };
        if (!holders.has(name)) return run();
        if (options.ifAvailable === true) {
          void Promise.resolve(callback(null)).then(resolve, reject);
          return;
        }
        const waiting = { name, grant: run };
        queue.push(waiting);
        options.signal?.addEventListener("abort", () => {
          const i = queue.indexOf(waiting);
          if (i >= 0) queue.splice(i, 1);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    },
  };
  const channels = new Map<ChannelLike, string>();
  const channel = (name: string): ChannelLike => {
    const c: ChannelLike = {
      onmessage: null,
      postMessage(m) {
        const data = structuredClone(m);
        for (const [other, its] of channels)
          if (other !== c && its === name) queueMicrotask(() => other.onmessage?.({ data }));
      },
      close() {
        channels.delete(c);
      },
    };
    channels.set(c, name);
    return c;
  };
  return { locks, channel, held: () => holders.size > 0 };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ActivityHub, one page", () => {
  it("takes the end without waiting, then long-polls from there and hands on the entries", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const r = recorder();
    const sub = hub.subscribe(r.listener);
    await flush();
    expect(calls.map((c) => [c.after, c.wait_ms])).toEqual([["end", 0]]);
    calls[0]?.answer(page(10));
    expect(await sub.start).toEqual(pos(10));
    await flush();
    expect(calls[1]).toMatchObject({ after: pos(10), wait_ms: 25_000 });
    calls[1]?.answer(page(12, [entry(11), entry(12)]));
    await flush();
    expect(r.heard).toEqual(["entries 11,12"]);
    expect(calls[2]).toMatchObject({ after: pos(12), wait_ms: 25_000 });
    sub.unsubscribe();
  });

  it("with has_more, reads again at once, even after an empty page", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const sub = hub.subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    calls[1]?.answer(page(1010, [], true));
    await flush();
    expect(calls[2]).toMatchObject({ after: pos(1010) });
    sub.unsubscribe();
  });

  it("an empty page with nothing more, answered at once (a stopping service), pauses a second", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const sub = hub.subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    calls[1]?.answer(page(10));
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(3);
    sub.unsubscribe();
  });

  it("410 again and again: the second in a row waits, and longer each time", async () => {
    const { source, calls } = controlled();
    new ActivityHub({ identity: USER, source }).subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(9));
    await flush();
    const expired = () =>
      webError(410, "handle_expired", { reason: "restored", current: pos(4, 1) });
    calls[1]?.fail(expired());
    await flush();
    expect(calls).toHaveLength(3);
    calls[2]?.fail(expired());
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(4);
    calls[3]?.fail(expired());
    await vi.advanceTimersByTimeAsync(1_999);
    expect(calls).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(5);
  });

  it("on 410 restored, the position becomes `current` and the listeners resync", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const r = recorder();
    const sub = hub.subscribe(r.listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    calls[1]?.fail(webError(410, "handle_expired", { reason: "restored", current: pos(4, 1) }));
    await flush();
    expect(r.heard).toEqual(["resync"]);
    expect(calls[2]).toMatchObject({ after: pos(4, 1), wait_ms: 25_000 });
    // Entries after the new position are handed on, though their seq is below the old start.
    calls[2]?.answer({ ...page(5, [entry(5)]), next_position: pos(5, 1) });
    await flush();
    expect(r.heard).toEqual(["resync", "entries 5"]);
    sub.unsubscribe();
  });

  it("on 401, tells the listeners and polls no more", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const r = recorder();
    hub.subscribe(r.listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    calls[1]?.fail(
      new WebError(401, { error: { code: "unauthenticated", reason: "expired" }, login: "/l" }),
    );
    await flush();
    expect(r.heard).toEqual(["unauthorized /l expired"]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(calls).toHaveLength(2);
    expect(hub.role).toBe("idle");
  });

  it("at the bound (429 busy), tries again after retry_after", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const sub = hub.subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    calls[1]?.fail(new WebError(429, { error: { code: "rate_limited", reason: "busy" } }, 1));
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls[2]).toMatchObject({ after: pos(10) });
    sub.unsubscribe();
  });

  it("on network errors and 5xx, backs off 1, 2, 4 … seconds, at most 30", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const sub = hub.subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    const delays = [1, 2, 4, 8, 16, 30, 30];
    for (const [i, d] of delays.entries()) {
      const call = calls[i + 1];
      call?.fail(i % 2 === 0 ? new TypeError("network") : webError(503, "unavailable"));
      await vi.advanceTimersByTimeAsync(d * 1000 - 1);
      expect(calls, `after failure ${i + 1}`).toHaveLength(i + 2);
      await vi.advanceTimersByTimeAsync(1);
      expect(calls, `after failure ${i + 1}`).toHaveLength(i + 3);
    }
    // A success starts it again from 1 second.
    calls[8]?.answer(page(11, [entry(11)]));
    await flush();
    calls[9]?.fail(new TypeError("network"));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(11);
    sub.unsubscribe();
  });

  it("a start that took no position resyncs once the poll has one", async () => {
    const { source, calls } = controlled();
    const hub = new ActivityHub({ identity: USER, source });
    const r = recorder();
    const sub = hub.subscribe(r.listener);
    await flush();
    calls[0]?.fail(new TypeError("network"));
    expect(await sub.start).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls[1]).toMatchObject({ after: "end", wait_ms: 0 });
    calls[1]?.answer(page(10));
    await flush();
    expect(r.heard).toEqual(["resync"]);
    sub.unsubscribe();
  });
});

describe("ActivityHub, the pages of one browser", () => {
  it("one page polls; the others ask it for its position and hear its entries", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: USER, source: b.source, ...browser });
    const ra = recorder();
    const rb = recorder();
    const subA = hubA.subscribe(ra.listener);
    await flush();
    a.calls[0]?.answer(page(10));
    expect(await subA.start).toEqual(pos(10));
    await flush();
    const subB = hubB.subscribe(rb.listener);
    await flush();
    expect([hubA.role, hubB.role]).toEqual(["leader", "follower"]);
    expect(await subB.start).toEqual(pos(10));
    a.calls[1]?.answer(page(12, [entry(11), entry(12)]));
    await flush();
    expect(ra.heard).toEqual(["entries 11,12"]);
    expect(rb.heard).toEqual(["entries 11,12"]);
    expect(b.calls).toHaveLength(0);
    subA.unsubscribe();
    subB.unsubscribe();
  });

  it("when the polling page closes, another takes over from the last position it heard", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: USER, source: b.source, ...browser });
    const subA = hubA.subscribe(recorder().listener);
    await flush();
    a.calls[0]?.answer(page(10));
    await flush();
    const rb = recorder();
    const subB = hubB.subscribe(rb.listener);
    await flush();
    a.calls[1]?.answer(page(15, [entry(15)]));
    await flush();
    expect(b.calls).toHaveLength(0);
    subA.unsubscribe();
    await flush();
    expect(hubB.role).toBe("leader");
    expect(b.calls.map((c) => [c.after, c.wait_ms])).toEqual([[pos(15), 25_000]]);
    b.calls[0]?.answer(page(16, [entry(16)]));
    await flush();
    expect(rb.heard).toEqual(["entries 15", "entries 16"]);
    subB.unsubscribe();
    await flush();
    expect(browser.held()).toBe(false);
  });

  it("a 401 ends only the page that got it: another takes over with its own session", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: USER, source: b.source, ...browser });
    const ra = recorder();
    const rb = recorder();
    hubA.subscribe(ra.listener);
    await flush();
    a.calls[0]?.answer(page(10));
    await flush();
    hubB.subscribe(rb.listener);
    await flush();
    a.calls[1]?.fail(new WebError(401, { error: { code: "unauthenticated" }, login: "/l" }));
    await flush();
    expect(ra.heard).toEqual(["unauthorized /l "]);
    expect(rb.heard).toEqual([]);
    expect([hubA.role, hubB.role]).toEqual(["idle", "leader"]);
    expect(b.calls.map((c) => c.after)).toEqual([pos(10)]);
    // Its own session voided too: told by its own 401.
    b.calls[0]?.fail(new WebError(401, { error: { code: "unauthenticated" }, login: "/l" }));
    await flush();
    expect(rb.heard).toEqual(["unauthorized /l "]);
    expect(browser.held()).toBe(false);
  });

  it("pages of two users share nothing: each polls, and hears its own only", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: OTHER_USER, source: b.source, ...browser });
    const ra = recorder();
    const rb = recorder();
    const subA = hubA.subscribe(ra.listener);
    await flush();
    a.calls[0]?.answer(page(10));
    const subB = hubB.subscribe(rb.listener);
    await flush();
    expect(b.calls.map((c) => c.after)).toEqual(["end"]);
    b.calls[0]?.answer(page(500));
    expect(await subA.start).toEqual(pos(10));
    expect(await subB.start).toEqual(pos(500));
    expect([hubA.role, hubB.role]).toEqual(["leader", "leader"]);
    await flush();
    a.calls[1]?.answer(page(11, [entry(11)]));
    b.calls[1]?.fail(webError(410, "handle_expired", { reason: "restored", current: pos(3, 1) }));
    await flush();
    expect(ra.heard).toEqual(["entries 11"]);
    expect(rb.heard).toEqual(["resync"]);
    expect(a.calls.at(-1)?.after).toEqual(pos(11));
    expect(b.calls.at(-1)?.after).toEqual(pos(3, 1));
  });

  it("a position the service refuses is dropped: the end again, and every page resyncs", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: USER, source: controlled().source, ...browser });
    const ra = recorder();
    const rb = recorder();
    hubA.subscribe(ra.listener);
    await flush();
    a.calls[0]?.answer(page(10));
    await flush();
    hubB.subscribe(rb.listener);
    await flush();
    a.calls[1]?.fail(webError(400, "invalid_argument", { reason: "malformed", param: "after" }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.calls[2]?.after).toBe("end");
    a.calls[2]?.answer(page(4));
    await flush();
    expect(ra.heard).toEqual(["resync"]);
    expect(rb.heard).toEqual(["resync"]);
    expect(a.calls[3]?.after).toEqual(pos(4));
    a.calls[3]?.answer(page(5, [entry(5)]));
    await flush();
    expect(ra.heard).toEqual(["resync", "entries 5"]);
    expect(rb.heard).toEqual(["resync", "entries 5"]);
  });

  it("a poll whose answer is long overdue is given up and made again", async () => {
    const { source, calls } = controlled();
    new ActivityHub({ identity: USER, source }).subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(10));
    await flush();
    await vi.advanceTimersByTimeAsync(39_999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_001);
    expect(calls.map((c) => c.after)).toEqual(["end", pos(10), pos(10)]);
  });

  it("a restore the polling page meets resyncs every page", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, ...browser });
    const hubB = new ActivityHub({ identity: USER, source: b.source, ...browser });
    hubA.subscribe(recorder().listener);
    await flush();
    a.calls[0]?.answer(page(10));
    await flush();
    const rb = recorder();
    hubB.subscribe(rb.listener);
    await flush();
    a.calls[1]?.fail(webError(410, "handle_expired", { reason: "restored", current: pos(3, 1) }));
    await flush();
    expect(rb.heard).toEqual(["resync"]);
  });

  it("where the browser refuses the lock, the page polls on its own", async () => {
    const { source, calls } = controlled();
    const locks: LocksLike = {
      request: () => Promise.reject(new DOMException("denied", "SecurityError")),
    };
    const hub = new ActivityHub({ identity: USER, source, locks, channel: fakeBrowser().channel });
    const sub = hub.subscribe(recorder().listener);
    await flush();
    calls[0]?.answer(page(7));
    expect(await sub.start).toEqual(pos(7));
    expect(hub.role).toBe("leader");
  });

  it("without a channel, each page polls on its own", async () => {
    const browser = fakeBrowser();
    const a = controlled();
    const b = controlled();
    const hubA = new ActivityHub({ identity: USER, source: a.source, locks: browser.locks });
    const hubB = new ActivityHub({ identity: USER, source: b.source, locks: browser.locks });
    hubA.subscribe(recorder().listener);
    hubB.subscribe(recorder().listener);
    await flush();
    expect([a.calls.length, b.calls.length]).toEqual([1, 1]);
    expect([hubA.role, hubB.role]).toEqual(["leader", "leader"]);
  });
});

describe("ActivityHub over the client and the mock's long poll", () => {
  it("a write wakes the waiting poll, and a restore resyncs from the current position", async () => {
    vi.useRealTimers();
    const store = createMockStore();
    const scenario: MockScenario = { mode: "server", state: "ok", store };
    const f: typeof fetch = async (input, init) => {
      const a = await handleMock(scenario, {
        method: init?.method ?? "GET",
        url: String(input),
        headers: {},
        body: "",
        ...(init?.signal ? { signal: init.signal } : {}),
      });
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), {
        status: a.status,
        headers: a.headers ?? {},
      });
    };
    const hub = new ActivityHub({ identity: USER, source: new WebClient({ fetch: f }) });
    const r = recorder();
    const sub = hub.subscribe(r.listener);
    expect(await sub.start).toEqual(pos(100));
    await vi.waitFor(() => expect(store.activity.waiting).toBe(1));
    appendMockActivity(store, { slot_id: SLOT as ActivityEntry["slot_id"] });
    await vi.waitFor(() => expect(r.heard).toEqual(["entries 101"]));
    expect(store.activity.calls.slice(0, 3)).toEqual([
      "?after=end&wait_ms=0",
      "?after=100%3A0&wait_ms=25000",
      "?after=101%3A0&wait_ms=25000",
    ]);
    await vi.waitFor(() => expect(store.activity.waiting).toBe(1));
    restoreMockActivity(store);
    await vi.waitFor(() => expect(r.heard).toEqual(["entries 101", "resync"]));
    await vi.waitFor(() =>
      expect(store.activity.calls.at(-1)).toBe("?after=101%3A1&wait_ms=25000"),
    );
    sub.unsubscribe();
    await vi.waitFor(() => expect(store.activity.waiting).toBe(0));
  });

  it("the mock refuses a fifth waiter with 429 busy", async () => {
    vi.useRealTimers();
    const store = createMockStore();
    const scenario: MockScenario = { mode: "server", state: "ok", store };
    const gone = new AbortController();
    const poll = () =>
      handleMock(scenario, {
        method: "GET",
        url: "/web/activity?after=100:0&wait_ms=30000",
        headers: {},
        body: "",
        signal: gone.signal,
      });
    const waits = [poll(), poll(), poll(), poll()];
    await vi.waitFor(() => expect(store.activity.waiting).toBe(4));
    const fifth = await poll();
    expect(fifth).toMatchObject({ status: 429, headers: { "retry-after": "1" } });
    expect((fifth.body as { error: { reason: string } }).error.reason).toBe("busy");
    gone.abort();
    await Promise.all(waits);
    expect(store.activity.waiting).toBe(0);
  });
});
