// The import holders' connection handling (./import-holders.ts), with a connection that stands in
// for the control database's: a hold is kept only once its lock is held and the connection's idle
// timeout is off, and any failure short of that closes the connection. Fictional IDs.

import { describe, expect, it } from "vitest";
import type { TenantId } from "./control-plane.ts";
import {
  controlImportHolders,
  HOLD_KEEPALIVE,
  type HolderConnection,
  ImportHoldLost,
} from "./import-holders.ts";

const TENANT = `tn_${"7".repeat(26)}` as TenantId;

/**
 * A holder connection whose writes answer in turn from `answers` (each write's statements get its
 * answer); it records the statements written (`sql`), counts its closes, and `lose` tells its
 * listeners it is gone, after which its reads fail as a connection gone does.
 */
function connection(
  answers: readonly (() => unknown)[],
): HolderConnection & { closes: number; sql: string[]; lose(): void } {
  let n = 0;
  let gone = false;
  const listeners: (() => void)[] = [];
  const c = {
    closes: 0,
    sql: [] as string[],
    lose: () => {
      gone = true;
      for (const f of listeners.splice(0)) f();
    },
    read: async () => {
      throw new Error(
        gone ? "terminating connection due to administrator command" : "not read here",
      );
    },
    write: async (fn: (tx: unknown) => Promise<unknown>) => {
      const answer = answers[n++];
      if (answer === undefined) throw new Error("no more writes expected");
      return fn({
        query: async (sql: string) => {
          c.sql.push(sql);
          return answer();
        },
      });
    },
    close: async () => {
      c.closes++;
    },
    onLost: (l: () => void) => {
      listeners.push(l);
    },
  };
  return c as unknown as HolderConnection & { closes: number; sql: string[]; lose(): void };
}

const holdersOver = (c: HolderConnection) =>
  controlImportHolders({
    db: { read: c.read, write: c.write } as unknown as HolderConnection,
    open: async () => c,
  });

describe("import holders: the holder connection", () => {
  it("the lock held but its idle timeout not turned off: the take fails and the connection is closed", async () => {
    const c = connection([
      () => ({ rows: [{ got: true }] }),
      () => {
        throw new Error("the connection went at the SET");
      },
    ]);
    await expect(holdersOver(c).take(TENANT)).rejects.toThrow("the connection went at the SET");
    expect(c.closes).toBe(1);
  });

  it("the lock not had: nothing kept, the connection closed", async () => {
    const c = connection([() => ({ rows: [{ got: false }] })]);
    expect(await holdersOver(c).take(TENANT)).toBeUndefined();
    expect(c.closes).toBe(1);
  });

  it("the lock held and the timeout off: the hold is kept, the connection open", async () => {
    const c = connection([() => ({ rows: [{ got: true }] }), () => ({ rows: [] })]);
    expect(await holdersOver(c).take(TENANT)).toBeDefined();
    expect(c.closes).toBe(0);
  });

  it("a read on the hold's connection once it is gone is the hold lost, as a write is", async () => {
    const c = connection([() => ({ rows: [{ got: true }] }), () => ({ rows: [] })]);
    const hold = await holdersOver(c).take(TENANT);
    if (hold === undefined) throw new Error("no hold");
    c.lose();
    await expect(hold.anchors.read(TENANT)).rejects.toBeInstanceOf(ImportHoldLost);
  });

  it("a hold turns its connection's keepalive on, keeps the hold when the database refuses it, and tells the first refusal once", async () => {
    const lock = () => ({ rows: [{ got: true }] });
    const ok = () => ({ rows: [] });
    const refused = () => {
      throw Object.assign(new Error("permission denied to set parameter"), { sqlState: "42501" });
    };
    const told: (string | undefined)[] = [];
    const first = connection([lock, ok, ok, refused, ok]);
    const second = connection([lock, ok, refused, ok, ok]);
    const conns = [first, second];
    const holders = controlImportHolders({
      db: { read: first.read, write: first.write } as unknown as HolderConnection,
      open: async () => conns.shift() as HolderConnection,
      onKeepaliveRefused: (sqlState) => told.push(sqlState),
    });
    expect(await holders.take(TENANT)).toBeDefined();
    expect(first.sql.slice(1)).toEqual(["SET idle_session_timeout = 0", ...HOLD_KEEPALIVE]);
    expect(HOLD_KEEPALIVE).toEqual([
      "SET tcp_keepalives_idle = 30",
      "SET tcp_keepalives_interval = 10",
      "SET tcp_keepalives_count = 3",
    ]);
    expect(first.closes).toBe(0);
    expect(told).toEqual(["42501"]);
    // Refused again on another hold of the same holders: not told again.
    expect(await holders.take(TENANT)).toBeDefined();
    expect(told).toEqual(["42501"]);
  });
});
