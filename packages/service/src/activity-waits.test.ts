// The waiting long polls of `activity` (05-surfaces section 14): whom a commit wakes, the bounds,
// and how a wait ends.

import type { AppendedHead } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  ACTIVITY_WAIT_DEFAULTS,
  type ActivityWaiterOf,
  ActivityWaits,
  LOCAL_ACTIVITY_WAIT_LIMITS,
  wakes,
} from "./activity-waits.ts";

const TENANT = `tn_${"1".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
const X = `ci_${"3".repeat(26)}`;
const Y = `ci_${"4".repeat(26)}`;
const A = `sl_${"A".repeat(16)}`;
const B = `sl_${"B".repeat(16)}`;

const user = (o: Partial<ActivityWaiterOf> = {}): ActivityWaiterOf => ({
  tenant: TENANT,
  kind: "user",
  actor: USER,
  visibility: { kind: "all" },
  includePrincipals: false,
  ...o,
});
const conn = (actor = X, slots = [A], o: Partial<ActivityWaiterOf> = {}): ActivityWaiterOf => ({
  tenant: TENANT,
  kind: "connection",
  actor,
  visibility: { kind: "scoped", slots: slots.map((slot) => ({ slot })) } as never,
  includePrincipals: false,
  ...o,
});
const head = (o: Partial<AppendedHead>): AppendedHead => ({
  seq: 10,
  type: "write.head",
  actor: USER,
  slot: A,
  ...o,
});

describe("whom a commit wakes", () => {
  it("a slot's operation: those that see the slot, in their slot, not excluding its actor", () => {
    expect(wakes(head({}), user())).toBe(true);
    expect(wakes(head({}), conn())).toBe(true);
    expect(wakes(head({ slot: B }), conn())).toBe(false);
    expect(wakes(head({}), user({ slot: B }))).toBe(false);
    expect(wakes(head({}), user({ slot: A }))).toBe(true);
    expect(wakes(head({}), user({ excludeActor: USER }))).toBe(false);
    expect(wakes(head({ actor: X }), user({ excludeActor: USER }))).toBe(true);
  });

  it("a deletion's confirmation and cancellation: whatever exclude_actor is; its execution not", () => {
    for (const type of ["deletion.confirmed", "deletion.cancelled"])
      expect(wakes(head({ type }), conn(X, [A], { excludeActor: USER }))).toBe(true);
    expect(wakes(head({ type: "deletion.executed" }), conn(X, [A], { excludeActor: USER }))).toBe(
      false,
    );
  });

  it("a whole slot's deletion carried out: the user session only; a deletion by sources carried out: the slot's readers", () => {
    const whole = head({ type: "deletion.executed", actor: "system", whole_slot: true });
    expect(wakes(whole, user())).toBe(true);
    expect(wakes(whole, user({ slot: A }))).toBe(true);
    expect(wakes(whole, conn())).toBe(false);
    expect(wakes(whole, conn(X, [A], { slot: A }))).toBe(false);
    expect(wakes(head({ type: "deletion.executed", actor: "system" }), conn())).toBe(true);
  });

  it("an operation with no slot: a user session with include_principals; a connection whose own range or state it changed, whatever its filters", () => {
    const scope = head({ type: "principal.scope_changed", slot: null, principal: X });
    expect(wakes(scope, user({ includePrincipals: true }))).toBe(true);
    expect(wakes(scope, user())).toBe(false);
    expect(wakes(scope, conn(X, [A], { slot: A, excludeActor: USER }))).toBe(true);
    expect(wakes(scope, conn(Y))).toBe(false);
    expect(wakes(head({ type: "principal.revoked", slot: null, principal: X }), conn())).toBe(true);
    expect(wakes(head({ type: "principal.registered", slot: null, principal: Y }), conn())).toBe(
      false,
    );
  });

  it("only the tenant's waiters, only those matched", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    const a = waits.register(conn(X, [A]));
    const b = waits.register(conn(Y, [B]));
    const other = waits.register({ ...conn(X, [A]), tenant: `tn_${"9".repeat(26)}` });
    waits.appended(TENANT, [head({})]);
    const never = new Promise<void>(() => {});
    const soon = waits.now() + 20;
    expect(await a.wait(soon, never)).toBe("woken");
    expect(await b.wait(soon, never)).toBe("timeout");
    expect(await other.wait(soon, never)).toBe("timeout");
  });
});

describe("the bounds", () => {
  it("2 a connection, 4 for the user's sessions, 8 a tenant, connections together 4", () => {
    const waits = new ActivityWaits(ACTIVITY_WAIT_DEFAULTS);
    const take = (of: ActivityWaiterOf) => waits.count(waits.register(of));
    expect(take(conn(X))).toBeUndefined();
    expect(take(conn(X))).toBeUndefined();
    expect(take(conn(X))).toBe("connection");
    expect(take(conn(Y))).toBeUndefined();
    expect(take(conn(Y))).toBeUndefined();
    expect(take(conn(`ci_${"5".repeat(26)}`))).toBe("connections");
    for (let i = 0; i < 4; i++) expect(take(user())).toBeUndefined();
    expect(take(user())).toBe("tenant");
    // The user's sessions alone: a fifth is past their own bound.
    const alone = new ActivityWaits(ACTIVITY_WAIT_DEFAULTS);
    for (let i = 0; i < 4; i++) expect(alone.count(alone.register(user()))).toBeUndefined();
    expect(alone.count(alone.register(user()))).toBe("user");
  });

  it("a registered waiter not counted takes no place; one removed gives its place back", () => {
    const waits = new ActivityWaits(ACTIVITY_WAIT_DEFAULTS);
    for (let i = 0; i < 5; i++) waits.register(conn(X));
    const a = waits.register(conn(X));
    const b = waits.register(conn(X));
    expect(waits.count(a)).toBeUndefined();
    expect(waits.count(b)).toBeUndefined();
    const c = waits.register(conn(X));
    expect(waits.count(c)).toBe("connection");
    a.end();
    expect(waits.count(c)).toBeUndefined();
  });

  it("a tenant at its bound, with a configuration of its own", () => {
    const waits = new ActivityWaits({ perConnection: 1, perUser: 1, max: 2, recheckMs: 0 });
    expect(waits.count(waits.register(user()))).toBeUndefined();
    expect(waits.count(waits.register(conn(X)))).toBeUndefined();
    expect(waits.count(waits.register(conn(Y)))).toBe("tenant");
  });
});

describe("how a wait ends", () => {
  const never = new Promise<void>(() => {});

  it("a wake between the read and the wait is kept: the wait ends at once", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    const w = waits.register(user());
    waits.appended(TENANT, [head({})]);
    expect(await w.wait(waits.now() + 60_000, never)).toBe("woken");
  });

  it("the check again comes before the timeout in the server mode; the local mode waits to the timeout", async () => {
    const server = new ActivityWaits({ ...ACTIVITY_WAIT_DEFAULTS, recheckMs: 10 });
    expect(await server.register(user()).wait(server.now() + 60_000, never)).toBe("recheck");
    const local = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    expect(await local.register(user()).wait(local.now() + 15, never)).toBe("timeout");
  });

  it("the client gone: closed", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    expect(await waits.register(user()).wait(waits.now() + 60_000, Promise.resolve())).toBe(
      "closed",
    );
  });

  it("the stop ends every wait at once, and every wait after it", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    const a = waits.register(user()).wait(waits.now() + 60_000, never);
    const b = waits.register(conn()).wait(waits.now() + 60_000, never);
    waits.stop();
    expect(await Promise.all([a, b])).toEqual(["stopping", "stopping"]);
    expect(waits.stopping).toBe(true);
    expect(await waits.register(user()).wait(waits.now() + 60_000, never)).toBe("stopping");
  });

  it("wakeTenant: every waiter of the tenant", async () => {
    const waits = new ActivityWaits(LOCAL_ACTIVITY_WAIT_LIMITS);
    const x = waits.register(conn(X));
    const u = waits.register(user());
    waits.wakeTenant(TENANT);
    const soon = () => waits.now() + 20;
    expect(await Promise.all([x.wait(soon(), never), u.wait(soon(), never)])).toEqual([
      "woken",
      "woken",
    ]);
  });
});
