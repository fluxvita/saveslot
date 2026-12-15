// A tenant's uses in flight in a process, bounded (02-architecture §5 «Rate limiting and quotas»):
// each tenant counted apart, a use let go once (a second call does nothing), a refusal told at most
// once a tenant a minute; and the pool's refusal answered `rate_limited` (`busy`) with
// `retry_after`. Fictional tenants.

import { describe, expect, it } from "vitest";
import { TenantAdmission } from "./admission.ts";
import { poolContractError } from "./server-callers.ts";
import { TenantPoolError } from "./tenant-pool.ts";

describe("TenantAdmission", () => {
  it("each tenant up to the bound, apart; let go once; past it, refused", () => {
    const a = new TenantAdmission(2, { now: () => 0 });
    const one = a.enter("tn_a");
    const two = a.enter("tn_a");
    expect(one).toBeTypeOf("function");
    expect(two).toBeTypeOf("function");
    expect(a.enter("tn_a")).toBeUndefined();
    // Another tenant is not counted with it.
    expect(a.enter("tn_b")).toBeTypeOf("function");
    one?.();
    one?.();
    expect(a.inFlight("tn_a")).toBe(1);
    expect(a.enter("tn_a")).toBeTypeOf("function");
    expect(a.enter("tn_a")).toBeUndefined();
  });

  it("a refusal told at most once a tenant a minute, each tenant apart", () => {
    let now = 0;
    const told: string[] = [];
    const a = new TenantAdmission(1, {
      now: () => now,
      onBusy: (tenant, limit) => told.push(`${tenant} ${limit}`),
    });
    a.enter("tn_a");
    a.enter("tn_b");
    a.enter("tn_a");
    a.enter("tn_a");
    a.enter("tn_b");
    expect(told).toEqual(["tn_a 1", "tn_b 1"]);
    now = 59_999;
    a.enter("tn_a");
    expect(told).toHaveLength(2);
    now = 60_000;
    a.enter("tn_a");
    expect(told).toEqual(["tn_a 1", "tn_b 1", "tn_a 1"]);
  });

  it("the bound is a whole number, at least 1", () => {
    for (const bad of [0, -1, 1.5, Number.NaN])
      expect(() => new TenantAdmission(bad, { now: () => 0 })).toThrow(RangeError);
  });

  it("the pool's refusal: rate_limited, busy, retry_after 1", () => {
    expect(poolContractError(new TenantPoolError("requests_max", "x"))).toMatchObject({
      code: "rate_limited",
      detail: { reason: "busy", retry_after: 1 },
    });
  });
});
