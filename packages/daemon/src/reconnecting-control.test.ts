// The server's control database across a break (02-architecture §7 «Break of the control database»): which
// connection is current, the number a drop decided on one connection checks again before it goes on
// (§8 «Format versions, export, import and restore», step ⑤).

import { ServerControlPlane } from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { describe, expect, it } from "vitest";
import { ReconnectingControlDatabase } from "./reconnecting-control.ts";

/** A connection that goes away when told. */
function connection() {
  const lost: (() => void)[] = [];
  const db: ControlDatabase = {
    read: async () => undefined as never,
    write: async () => undefined as never,
    close: async () => {},
    onLost: (l) => {
      lost.push(l);
    },
  };
  return {
    db,
    goes: () => {
      for (const l of lost.splice(0)) l();
    },
  };
}

describe("ReconnectingControlDatabase.connection", () => {
  it("changes with each connection attached, and is undefined while there is none", () => {
    const first = connection();
    const r = new ReconnectingControlDatabase(first.db);
    r.onBreak(() => {});
    const a = r.connection;
    expect(a).toBeDefined();
    // Asked again on the same connection: the same.
    expect(r.connection).toBe(a);
    first.goes();
    expect(r.connection).toBeUndefined();
    const second = connection();
    r.attach(second.db);
    const b = r.connection;
    expect(b).toBeDefined();
    expect(b).not.toBe(a);
    // Given up: none for good.
    r.giveUp();
    expect(r.connection).toBeUndefined();
  });
});

describe("the control plane over it", () => {
  it("passes on which connection is current, as a drop checks it again before it goes on", () => {
    const first = connection();
    const r = new ReconnectingControlDatabase(first.db);
    r.onBreak(() => {});
    const cp = ServerControlPlane.over(r);
    const a = cp.connection();
    expect(a).toBeDefined();
    expect(a).toBe(r.connection);
    first.goes();
    expect(cp.connection()).toBeUndefined();
    r.attach(connection().db);
    expect(cp.connection()).toBeDefined();
    expect(cp.connection()).not.toBe(a);
  });

  it("retired, before the lock is let go: none, while calls still go to the connection", async () => {
    const c = connection();
    let written = 0;
    const db: ControlDatabase = { ...c.db, write: async () => written++ as never };
    const r = new ReconnectingControlDatabase(db);
    const cp = ServerControlPlane.over(r);
    expect(cp.connection()).toBeDefined();
    r.retire();
    expect(cp.connection()).toBeUndefined();
    await r.write(async () => undefined);
    expect(written).toBe(1);
  });
});
