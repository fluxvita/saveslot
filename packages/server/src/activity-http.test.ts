// `activity` over HTTP (05-surfaces section 14): the query string, and the long poll's loop with
// reads given by the test: what it answers, what each read after a wake-up reads on from, the
// uses at their bound, the bounds, and the stop.

import {
  type ActivityWaiterOf,
  ActivityWaits,
  ContractError,
  LOCAL_ACTIVITY_WAIT_LIMITS,
  waiterOf,
} from "@fluxvita/saveslot-service";
import { describe, expect, it } from "vitest";
import { activityParams, longPoll } from "./activity-http.ts";

const TENANT = `tn_${"1".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
const SLOT = `sl_${"A".repeat(16)}`;
const of: ActivityWaiterOf = {
  tenant: TENANT,
  kind: "user",
  actor: USER,
  visibility: { kind: "all" },
  includePrincipals: false,
};
const page = (seq: number, entries: unknown[] = []) => ({
  entries,
  has_more: false,
  next_position: { seq, restore_count: 0 },
});
const never = new Promise<void>(() => {});
const head = { seq: 11, type: "write.head", actor: USER, slot: SLOT };
const LIMITS = { perConnection: 1, perUser: 1, max: 2, recheckMs: 0 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the query string", () => {
  it("positions; end for after only; numbers and the boolean from their text; the route's mode", () => {
    expect(
      activityParams(
        { after: "12:0", limit: "5", wait_ms: "100", include_principals: "true" },
        "feed",
      ),
    ).toEqual({
      after: { seq: 12, restore_count: 0 },
      limit: 5,
      wait_ms: 100,
      include_principals: true,
      mode: "feed",
    });
    expect(activityParams({ after: "end" }, "feed")).toMatchObject({ after: "end" });
    expect(() => activityParams({ before: "end" }, "feed")).toThrow(ContractError);
    expect(() => activityParams({ mode: "feed" }, "feed")).toThrow(ContractError);
    // The path's slot over the query's.
    expect(activityParams({ slot: "other" }, "tables", "alpha")).toMatchObject({ slot: "alpha" });
  });

  it("a slot by its ID is waited on by it; a name, one of the shape sl_… included, by every slot seen", () => {
    const who = { kind: "user", actor: USER, scopes: [], visibility: { kind: "all" } } as never;
    expect(waiterOf(TENANT, who, { slot: SLOT }).slot).toBe(SLOT);
    expect(waiterOf(TENANT, who, { slot: "sl_notes" }).slot).toBeUndefined();
    expect(waiterOf(TENANT, who, { exclude_actor: "self" }).excludeActor).toBe(USER);
  });
});

describe("the long poll", () => {
  it("a read after a wake-up reads on from the page before's position, not from a later end", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    const asked: unknown[] = [];
    const answered = longPoll({
      waits,
      of,
      waitMs: 5_000,
      closed: never,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async (after) => {
          asked.push(after);
          return page(11, [{ seq: 11 }]);
        },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    waits.appended(TENANT, [head]);
    expect(await answered).toEqual(page(11, [{ seq: 11 }]));
    expect(asked).toEqual([{ seq: 10, restore_count: 0 }]);
  });

  it("the uses at their bound: no read, waiting on; at the timeout, the last page read", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    let agains = 0;
    const t0 = Date.now();
    const answered = longPoll({
      waits,
      of,
      waitMs: 200,
      closed: never,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async () => {
          agains++;
          return "busy";
        },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    waits.appended(TENANT, [head]);
    expect(await answered).toEqual(page(10));
    expect(Date.now() - t0).toBeGreaterThanOrEqual(180);
    // The wake-up's read, then the timeout's.
    expect(agains).toBe(2);
  });

  it("a page with an entry, or more to read, is answered at once: nothing counted, nothing released", async () => {
    const waits = new ActivityWaits({ perConnection: 1, perUser: 1, max: 2, recheckMs: 0 });
    let released = 0;
    for (const first of [page(10, [{ seq: 10 }]), { ...page(10), has_more: true }]) {
      expect(
        await longPoll({
          waits,
          of,
          waitMs: 5_000,
          closed: never,
          read: { first: async () => first, release: () => released++, again: async () => first },
        }),
      ).toEqual(first);
    }
    expect(released).toBe(0);
  });

  it("a bound full: rate_limited busy with retry_after 1; the place given back once answered", async () => {
    const waits = new ActivityWaits({ perConnection: 1, perUser: 1, max: 2, recheckMs: 0 });
    const closing: (() => void)[] = [];
    const wait = () =>
      longPoll({
        waits,
        of,
        waitMs: 5_000,
        closed: new Promise<void>((r) => closing.push(r)),
        read: { first: async () => page(10), release: () => {}, again: async () => page(10) },
      });
    const first = wait();
    await new Promise((r) => setTimeout(r, 20));
    await expect(wait()).rejects.toMatchObject({
      code: "rate_limited",
      detail: { reason: "busy", retry_after: 1 },
    });
    closing[0]?.();
    expect(await first).toEqual(page(10));
    const again = wait();
    await new Promise((r) => setTimeout(r, 20));
    waits.stop();
    expect(await again).toEqual(page(10));
  });

  it("the stop: a waiting call answered with its last read; after it, the first read is the answer", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    let agains = 0;
    const read = {
      first: async () => page(10),
      release: () => {},
      again: async () => {
        agains++;
        return page(12);
      },
    };
    const waiting = longPoll({ waits, of, waitMs: 30_000, closed: never, read });
    await new Promise((r) => setTimeout(r, 20));
    waits.stop();
    expect(await waiting).toEqual(page(10));
    const t0 = Date.now();
    expect(await longPoll({ waits, of, waitMs: 30_000, closed: never, read })).toEqual(page(10));
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(agains).toBe(0);
  });
  it("a commit between the first read's snapshot and its end wakes the wait (register before read)", async () => {
    const waits = new ActivityWaits(LIMITS);
    const t0 = Date.now();
    const r = await longPoll({
      waits,
      of,
      waitMs: 3_000,
      closed: never,
      read: {
        first: async () => {
          // The read's snapshot taken: a commit lands before the wait starts.
          waits.appended(TENANT, [head]);
          return page(10);
        },
        release: () => {},
        again: async () => page(11, [{ seq: 11 }]),
      },
    });
    expect(r).toEqual(page(11, [{ seq: 11 }]));
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("a commit during a read after a wake-up is kept for the next wait", async () => {
    const waits = new ActivityWaits(LIMITS);
    let n = 0;
    const t0 = Date.now();
    const p = longPoll({
      waits,
      of,
      waitMs: 3_000,
      closed: never,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async () => {
          n++;
          if (n === 1) {
            waits.appended(TENANT, [head]);
            return page(10);
          }
          return page(12, [{ seq: 12 }]);
        },
      },
    });
    await sleep(20);
    waits.appended(TENANT, [head]);
    expect(await p).toEqual(page(12, [{ seq: 12 }]));
    expect(Date.now() - t0).toBeLessThan(1_000);
  });

  it("the client gone during a read after a wake-up: answered, its place given back", async () => {
    const waits = new ActivityWaits(LIMITS);
    let close!: () => void;
    const closed = new Promise<void>((r) => {
      close = r;
    });
    const p = longPoll({
      waits,
      of,
      waitMs: 3_000,
      closed,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async () => {
          close();
          await sleep(10);
          return page(10);
        },
      },
    });
    await sleep(20);
    waits.appended(TENANT, [head]);
    const t0 = Date.now();
    expect(await p).toEqual(page(10));
    expect(Date.now() - t0).toBeLessThan(500);
    // The place is free again: a second waiter is counted.
    const q = longPoll({
      waits,
      of,
      waitMs: 100,
      closed: never,
      read: { first: async () => page(10), release: () => {}, again: async () => page(10) },
    });
    expect(await q).toEqual(page(10));
  });

  it("a read after a wake-up that throws gives its place back", async () => {
    const waits = new ActivityWaits(LIMITS);
    const p = longPoll({
      waits,
      of,
      waitMs: 3_000,
      closed: never,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async () => {
          throw new Error("revoked");
        },
      },
    });
    await sleep(20);
    waits.appended(TENANT, [head]);
    await expect(p).rejects.toThrow("revoked");
    const q = longPoll({
      waits,
      of,
      waitMs: 50,
      closed: never,
      read: { first: async () => page(10), release: () => {}, again: async () => page(10) },
    });
    expect(await q).toEqual(page(10));
  });

  it("no check again: a wake-up whose read finds the uses at their bound is read again a second later", async () => {
    const waits = new ActivityWaits(LIMITS);
    let n = 0;
    const t0 = Date.now();
    const answered = longPoll({
      waits,
      of,
      waitMs: 10_000,
      closed: never,
      read: {
        first: async () => page(10),
        release: () => {},
        again: async () => (++n === 1 ? "busy" : page(11, [{ seq: 11 }])),
      },
    });
    await sleep(20);
    waits.appended(TENANT, [head]);
    expect(await answered).toEqual(page(11, [{ seq: 11 }]));
    const ms = Date.now() - t0;
    expect(ms).toBeGreaterThanOrEqual(900);
    expect(ms).toBeLessThan(3_000);
    expect(n).toBe(2);
  });
});
