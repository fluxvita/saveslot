// A tenant's read-only connections (02-architecture §7 «Connection»): how reads are given a
// connection, the process's places, a refused or lost read-only connection, an opening refused as
// too many, the residue clean-up's `VACUUM FULL` after this process's reads, and closing.

import type { ReadTx } from "@fluxvita/saveslot-kernel";
import pg from "pg";
import { describe, expect, it } from "vitest";
import {
  PostgresBackend,
  type PostgresBackendOptions,
  type PostgresTenantStore,
} from "./backend.ts";
import type { MakeClient } from "./connection.ts";
import { PostgresStoreError } from "./errors.ts";
import { ReadConnections, type ReadPlace } from "./read-connections.ts";
import { CELL, testCell, testPostgres } from "./testing/test-postgres.fixture.ts";

const T = 60_000;

/** A gate a transaction waits at until it is opened. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((f) => {
    open = f;
  });
  return { open, opened };
}

const until = async (what: () => boolean, ms = 10_000): Promise<void> => {
  const end = performance.now() + ms;
  while (!what()) {
    if (performance.now() > end) throw new Error("not reached in time");
    await new Promise((f) => setTimeout(f, 10));
  }
};

describe("the places, with no server", () => {
  const place = (owner: object, idle: number | undefined, closed: ReadPlace[]): ReadPlace => {
    const p: ReadPlace = {
      owner,
      idleSince: () => idle,
      close: () => {
        closed.push(p);
        places.give(p);
      },
    };
    return p;
  };
  let places = new ReadConnections(2);

  it("free ones first; then the idlest of another owner's; none of its own, none busy", () => {
    places = new ReadConnections(2);
    const a = {};
    const b = {};
    const closed: ReadPlace[] = [];
    expect(places.take(a)).toBe(true);
    const a1 = place(a, 5, closed);
    places.opened(a1);
    expect(places.take(a)).toBe(true);
    const a2 = place(a, 3, closed);
    places.opened(a2);
    expect(places.held).toBe(2);
    // Its own are not taken.
    expect(places.take(a)).toBe(false);
    // Another's: the one idle for longest.
    expect(places.take(b)).toBe(true);
    expect(closed).toEqual([a2]);
    places.failed();
    expect(places.held).toBe(1);
  });

  it("a busy one is never taken; closeIdle closes the idle ones only", () => {
    places = new ReadConnections(2);
    const a = {};
    const closed: ReadPlace[] = [];
    places.take(a);
    const busy = place(a, undefined, closed);
    places.opened(busy);
    places.take(a);
    const idle = place(a, 1, closed);
    places.opened(idle);
    const other = {};
    expect(places.take(other)).toBe(true);
    expect(closed).toEqual([idle]);
    places.opened(place(other, undefined, closed));
    expect(places.take({})).toBe(false);
    expect(places.closeIdle()).toBe(0);
    expect(places.held).toBe(2);
  });

  it("a limit of 0 takes none", () => {
    expect(new ReadConnections(0).take({})).toBe(false);
    expect(() => new ReadConnections(-1)).toThrow(RangeError);
  });
});

const cell = testCell();

describe.skipIf(cell === undefined)("against a server", () => {
  const pgs = testPostgres(cell);
  const backendWith = (
    readConnections: number,
    more: Partial<PostgresBackendOptions> = {},
    make?: MakeClient,
  ) => new PostgresBackend({ cells: { [CELL]: pgs.cell }, readConnections, ...more }, make);

  const pid = async (tx: ReadTx) =>
    ((await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0] as { p: number }).p;

  /** `n` reads at once, each holding its transaction until `release`: the server processes they ran on. */
  function heldReads(s: PostgresTenantStore, n: number) {
    const g = gate();
    let started = 0;
    const pids = new Set<number>();
    const done = Promise.all(
      Array.from({ length: n }, () =>
        s.read(async (tx) => {
          pids.add(await pid(tx));
          started++;
          await g.opened;
        }),
      ),
    );
    return { started: () => started, pids, release: g.open, done };
  }

  async function opened(b: PostgresBackend): Promise<PostgresTenantStore> {
    return b.open(pgs.ref(pgs.name()), { create: true });
  }

  const ownPid = (s: PostgresTenantStore) => s.write(async (tx) => pid(tx));

  it(
    "a read alone takes the store's own; at once, three transactions, the fourth waits",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      try {
        const own = await ownPid(s);
        expect(await s.read(pid)).toBe(own);
        expect(b.readConnectionsHeld()).toBe(0);
        const r = heldReads(s, 4);
        await until(() => r.started() === 3);
        await new Promise((f) => setTimeout(f, 100));
        expect(r.started()).toBe(3);
        expect(r.pids.size).toBe(3);
        expect(r.pids.has(own)).toBe(true);
        expect(b.readConnectionsHeld()).toBe(2);
        r.release();
        await r.done;
        expect(r.pids.size).toBe(3);
      } finally {
        await s.close();
      }
      expect(b.readConnectionsHeld()).toBe(0);
    },
    T,
  );

  it(
    "with read-only connections idle, reads take them and a write does not wait behind them",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      try {
        const own = await ownPid(s);
        const warm = heldReads(s, 3);
        await until(() => warm.started() === 3);
        warm.release();
        await warm.done;
        // Both idle: the reads go to the read-only connections.
        const r = heldReads(s, 2);
        await until(() => r.started() === 2);
        expect(r.pids.has(own)).toBe(false);
        // The store's own is free for a write while they hold.
        await s.write((tx) => tx.exec("CREATE TABLE w (x int)"));
        r.release();
        await r.done;
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "the places full: another tenant's idle one gives way; with none idle, the reads wait and none fails",
    async () => {
      const b = backendWith(2);
      const a = await opened(b);
      const c = await opened(b);
      try {
        const ra = heldReads(a, 3);
        await until(() => ra.started() === 3);
        ra.release();
        await ra.done;
        expect(b.readConnectionsHeld()).toBe(2);
        // c takes a's two idle places.
        const rc = heldReads(c, 3);
        await until(() => rc.started() === 3);
        expect(rc.pids.size).toBe(3);
        expect(b.readConnectionsHeld()).toBe(2);
        // c's hold them: a's reads go one after another on a's own, and all are answered.
        let atOnce = 0;
        let most = 0;
        const reads = Array.from({ length: 3 }, () =>
          a.read(async () => {
            most = Math.max(most, ++atOnce);
            await new Promise((f) => setTimeout(f, 30));
            atOnce--;
          }),
        );
        await Promise.all(reads);
        expect(most).toBe(1);
        rc.release();
        await rc.done;
      } finally {
        await a.close();
        await c.close();
      }
    },
    T,
  );

  it(
    "a limit of 0: no read-only connection, one transaction at a time, as before",
    async () => {
      const b = backendWith(0);
      const s = await opened(b);
      try {
        let atOnce = 0;
        let most = 0;
        await Promise.all(
          Array.from({ length: 4 }, () =>
            s.read(async () => {
              most = Math.max(most, ++atOnce);
              await new Promise((f) => setTimeout(f, 20));
              atOnce--;
            }),
          ),
        );
        expect(most).toBe(1);
        expect(b.readConnectionsHeld()).toBe(0);
      } finally {
        await s.close();
      }
    },
    T,
  );

  /** The driver's client, refusing a connection to `database` as too many while `refuse()` says so. */
  function refusing(database: () => string | undefined, refuse: () => boolean): MakeClient {
    return (config) => {
      const client = new pg.Client(config);
      if (config.database === database() && refuse()) {
        client.connect = (() => {
          const e = Object.assign(new pg.DatabaseError("too many connections", 20, "error"), {
            severity: "FATAL",
            code: "53300",
          });
          return Promise.reject(e);
        }) as typeof client.connect;
      }
      return client;
    };
  }

  it(
    "a read-only connection refused: the reads are answered on what the tenant has, told once a minute",
    async () => {
      let db: string | undefined;
      let refuse = false;
      const events: [string, Readonly<Record<string, string | number>>][] = [];
      const b = backendWith(
        10,
        { onEvent: (e, f) => events.push([e, f]) },
        refusing(
          () => db,
          () => refuse,
        ),
      );
      db = pgs.name();
      const s = await b.open(pgs.ref(db), { create: true });
      try {
        refuse = true;
        for (let round = 0; round < 2; round++) {
          const r = heldReads(s, 3);
          await until(() => r.started() === 1);
          await new Promise((f) => setTimeout(f, 100));
          expect(r.started()).toBe(1);
          r.release();
          await r.done;
          expect(r.pids.size).toBe(1);
        }
        expect(b.readConnectionsHeld()).toBe(0);
        expect(events).toEqual([["read_connection_refused", { database: db, sql_state: "53300" }]]);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "an opening refused as too many closes the idle read-only connections and is tried again",
    async () => {
      let refused = 0;
      let target: string | undefined;
      const b = backendWith(
        10,
        {},
        refusing(
          () => target,
          () => refused++ < 2,
        ),
      );
      const a = await opened(b);
      try {
        const r = heldReads(a, 3);
        await until(() => r.started() === 3);
        r.release();
        await r.done;
        expect(b.readConnectionsHeld()).toBe(2);
        target = pgs.name();
        const begun = performance.now();
        const c = await b.open(pgs.ref(target), { create: true });
        await c.close();
        expect(refused).toBe(4); // twice refused, then made: not there yet, made, connected to again
        expect(performance.now() - begun).toBeLessThan(1_000 + 2_000);
        expect(b.readConnectionsHeld()).toBe(0);
        // With none to close, refused at once.
        refused = 0;
        const again = pgs.name();
        target = again;
        await expect(b.open(pgs.ref(again), { create: true })).rejects.toMatchObject({
          sqlState: "53300",
        });
        expect(refused).toBe(1);
      } finally {
        await a.close();
      }
    },
    T,
  );

  it(
    "a read-only connection ended by the server: the store is to be opened again; the use on its own goes on",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      try {
        const own = await ownPid(s);
        await s.write((tx) => tx.exec("CREATE TABLE w (x int)"));
        // A write holds the store's own; two reads take read-only connections.
        const w = gate();
        const writing = s.write(async (tx) => {
          await w.opened;
          await tx.exec("INSERT INTO w VALUES (1)");
        });
        const g = gate();
        const pids: number[] = [];
        const reads = [0, 1].map(() =>
          s
            .read(async (tx) => {
              pids.push(await pid(tx));
              await g.opened;
              await tx.query("SELECT 1");
            })
            .then(
              () => "ok",
              (e: unknown) => (e instanceof PostgresStoreError ? e.code : "other"),
            ),
        );
        await until(() => pids.length === 2);
        expect(pids).not.toContain(own);
        await pgs.admin("SELECT pg_terminate_backend($1)", [pids[0] as number]);
        await until(() => !s.usable);
        g.open();
        expect((await Promise.all(reads)).sort()).toEqual(["connection_lost", "ok"]);
        w.open();
        await writing;
        // Still answered on the connections still good, none opened anew.
        expect(
          await s.read(async (tx) => (await tx.query("SELECT count(*)::int AS n FROM w")).rows[0]),
        ).toEqual({
          n: 1,
        });
        expect(b.readConnectionsHeld()).toBe(1);
      } finally {
        await s.close();
      }
      expect(b.readConnectionsHeld()).toBe(0);
    },
    T,
  );

  it(
    "unused for the idle time, a read-only connection is closed; sever ends them at once",
    async () => {
      const b = backendWith(10, { readerIdleMs: 200 });
      const s = await opened(b);
      try {
        const r = heldReads(s, 3);
        await until(() => r.started() === 3);
        r.release();
        await r.done;
        expect(b.readConnectionsHeld()).toBe(2);
        await until(() => b.readConnectionsHeld() === 0, 5_000);
        const again = heldReads(s, 3);
        await until(() => again.started() === 3);
        again.release();
        await again.done;
        expect(b.readConnectionsHeld()).toBe(2);
        s.sever();
        expect(b.readConnectionsHeld()).toBe(0);
        expect(s.usable).toBe(false);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "closing: the read-only connections close too, none left on the database",
    async () => {
      const b = backendWith(10);
      const db = pgs.name();
      const s = await b.open(pgs.ref(db), { create: true });
      const r = heldReads(s, 3);
      await until(() => r.started() === 3);
      const closing = s.close();
      r.release();
      await r.done;
      await closing;
      expect(b.readConnectionsHeld()).toBe(0);
      const left = async () =>
        (
          await pgs.admin("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1", [
            db,
          ])
        ).rows[0]?.["n"];
      const end = performance.now() + 10_000;
      let n = await left();
      while (n !== 0 && performance.now() < end) {
        await new Promise((f) => setTimeout(f, 50));
        n = await left();
      }
      expect(n).toBe(0);
    },
    T,
  );

  it(
    "closing while a read-only connection is still being opened: it is closed before the close resolves",
    async () => {
      const db = pgs.name();
      let slow = false;
      // Connections to the tenant's database open or not yet ended. Once `slow` is set they take
      // 300 ms to come up: the read-only one the second read asks for is still being opened when
      // the store is closed.
      const live = new Set<pg.Client>();
      const make: MakeClient = (config) => {
        const client = new pg.Client(config);
        if (config.database !== db) return client;
        const connect = client.connect.bind(client);
        const end = client.end.bind(client);
        const late = slow;
        client.connect = (async () => {
          if (late) await new Promise((f) => setTimeout(f, 300));
          const c = await connect();
          live.add(client);
          return c;
        }) as typeof client.connect;
        client.end = (async () => {
          live.delete(client);
          await end();
        }) as typeof client.end;
        return client;
      };
      const b = backendWith(10, {}, make);
      const s = await b.open(pgs.ref(db), { create: true });
      slow = true;
      const r = heldReads(s, 2);
      await until(() => r.started() === 1);
      const closing = s.close();
      r.release();
      // The read still waiting for a connection is refused as the store closes.
      await r.done.catch(() => {});
      await closing;
      expect(live.size).toBe(0);
      expect(b.readConnectionsHeld()).toBe(0);
    },
    T,
  );

  it("the residue clean-up's VACUUM FULL waits for this process's reads on the read-only connections", async () => {
    let hold: Promise<unknown> | undefined;
    let s!: PostgresTenantStore;
    const b = backendWith(10, {
      purgeSnapshotWaitMs: 30_000,
      purgeLockWaitMs: 300,
      purgeBeforeStep: async (step) => {
        if (step !== "rewrite" || hold !== undefined) return;
        // Two reads of the table: the first on the store's own, the second on a read-only
        // connection, holding its lock past the clean-up's wait for locks.
        const slow = (ms: number) =>
          s.read(async (tx) => {
            await tx.query("SELECT count(*) FROM notes");
            await new Promise((f) => setTimeout(f, ms));
          });
        hold = Promise.all([slow(100), slow(1_500)]);
        await until(() => b.readConnectionsHeld() >= 1);
      },
    });
    s = await opened(b);
    try {
      await s.write((tx) => tx.exec("CREATE TABLE notes (x text); INSERT INTO notes VALUES ('a')"));
      await s.write((tx) => tx.exec("DELETE FROM notes"));
      let r = await s.purgeResidue(["notes"]);
      for (let i = 0; i < 60 && !r.ok && r.why === "snapshot_timeout"; i++) {
        hold = undefined;
        await new Promise((f) => setTimeout(f, 1000));
        r = await s.purgeResidue(["notes"]);
      }
      expect(r).toMatchObject({ ok: true });
      await hold;
    } finally {
      await s.close();
    }
  }, 240_000);

  it(
    "a read waiting keeps its turn on the store's own: a write asked after it does not go first",
    async () => {
      const b = backendWith(1);
      const s = await opened(b);
      try {
        await s.write((tx) => tx.exec("CREATE TABLE w (x int)"));
        const order: string[] = [];
        // The store's own held by a write, the one read-only connection by a long read.
        const w1 = gate();
        const first = s.write(async (tx) => {
          await w1.opened;
          await tx.exec("INSERT INTO w VALUES (1)");
        });
        const long = gate();
        let longOn = false;
        const longRead = s.read(async (tx) => {
          longOn = true;
          await long.opened;
          await tx.query("SELECT 1");
        });
        await until(() => longOn);
        const waiting = s.read(async (tx) => {
          order.push("read");
          return (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM w")).rows[0]?.n;
        });
        const next = s.write(async (tx) => {
          order.push("write");
          await tx.exec("INSERT INTO w VALUES (2)");
        });
        w1.open();
        await first;
        // Its turn there came before the write's, while the read-only connection is still busy.
        expect(await waiting).toBe(1);
        await next;
        expect(order).toEqual(["read", "write"]);
        long.open();
        await longRead;
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "a read's record goes before the reads waiting for a connection",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      // The store's own held by a write; a read on each of the two read-only connections, each
      // released on its own, so that one connection comes free at a time.
      const w = gate();
      try {
        const writing = s.write(async () => {
          await w.opened;
        });
        const r1 = heldReads(s, 1);
        await until(() => r1.started() === 1);
        const r2 = heldReads(s, 1);
        await until(() => r2.started() === 1);
        const order: string[] = [];
        const later = [1, 2].map((i) =>
          s.read(async () => {
            order.push(`read ${i}`);
          }),
        );
        const record = s.recordReads(async () => {
          order.push("record");
        });
        // The one connection that comes free goes to the record, asked after both reads. Released
        // together, the record and a read would start on two connections at once, in either order.
        r1.release();
        await r1.done;
        await record;
        expect(order[0]).toBe("record");
        // The reads then run on the read-only connections, the store's own still held by the write.
        r2.release();
        await r2.done;
        await Promise.all(later);
        expect([...order].sort()).toEqual(["read 1", "read 2", "record"]);
        w.open();
        await writing;
      } finally {
        w.open();
        await s.close();
      }
    },
    T,
  );

  it(
    "a read's record does not go ahead of a write already waiting on the store's own",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      try {
        const w1 = gate();
        const first = s.write(async () => {
          await w1.opened;
        });
        const r = heldReads(s, 2);
        await until(() => r.started() === 2);
        const order: string[] = [];
        const second = s.write(async () => {
          order.push("write");
        });
        const record = s.recordReads(async () => {
          order.push("record");
        });
        // The store's own comes free first, the read-only connections still held.
        w1.open();
        await first;
        await second;
        await record;
        expect(order).toEqual(["write", "record"]);
        r.release();
        await r.done;
      } finally {
        await s.close();
      }
    },
    T,
  );

  /** Whether a server process of `pid` is still there. */
  const alive = async (p: number) =>
    (await pgs.admin("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1", [p]))
      .rows[0]?.["n"] === 1;

  it(
    "sever ends the read-only connections also after the store's own was found gone, and while closing",
    async () => {
      for (const how of ["failed", "closing"] as const) {
        const b = backendWith(10);
        const s = await opened(b);
        const own = await ownPid(s);
        await s.write((tx) => tx.exec("CREATE TABLE w (x int)"));
        // A write holds the store's own, so that the record runs on a read-only connection.
        const w = gate();
        const writing = s
          .write(async () => {
            await w.opened;
          })
          .catch(() => {});
        const g = gate();
        let readerPid: number | undefined;
        const record = s
          .recordReads(async (tx) => {
            readerPid = await pid(tx);
            await g.opened;
            await tx.exec("INSERT INTO w VALUES (1)");
          })
          .then(
            () => "committed",
            () => "refused",
          );
        await until(() => readerPid !== undefined);
        expect(readerPid).not.toBe(own);
        w.open();
        await writing;
        let closing: Promise<void> | undefined;
        if (how === "failed") {
          await pgs.admin("SELECT pg_terminate_backend($1)", [own]);
          await expect(s.write((tx) => tx.exec("INSERT INTO w VALUES (2)"))).rejects.toMatchObject({
            code: "connection_lost",
          });
        } else {
          closing = s.close();
        }
        s.sever();
        expect(b.readConnectionsHeld()).toBe(0);
        // Ended on the server before the record could commit.
        const end = performance.now() + 5_000;
        while ((await alive(readerPid as number)) && performance.now() < end)
          await new Promise((f) => setTimeout(f, 20));
        expect(await alive(readerPid as number)).toBe(false);
        g.open();
        expect(await record).toBe("refused");
        await closing;
        await s.close();
      }
    },
    T,
  );

  it(
    "a connection a request waits for, refused as too many, makes room among the idle read-only connections",
    async () => {
      const b = backendWith(10);
      const s = await opened(b);
      try {
        const r = heldReads(s, 3);
        await until(() => r.started() === 3);
        r.release();
        await r.done;
        expect(b.readConnectionsHeld()).toBe(2);
        let tries = 0;
        const tooMany = () =>
          Object.assign(new Error("too many connections"), { sqlState: "53300" });
        const got = await b.withRoom(async () => {
          tries++;
          // As the control database's connection is refused, and then as wrapped in a store error.
          if (tries === 1) throw tooMany();
          if (tries === 2)
            throw new PostgresStoreError("connection_failed", "x", { cause: tooMany() });
          return "held";
        });
        expect(got).toBe("held");
        expect(tries).toBe(3);
        expect(b.readConnectionsHeld()).toBe(0);
        // None left to close: refused at once.
        tries = 0;
        await expect(
          b.withRoom(async () => {
            tries++;
            throw tooMany();
          }),
        ).rejects.toMatchObject({ sqlState: "53300" });
        expect(tries).toBe(1);
      } finally {
        await s.close();
      }
    },
    T,
  );
});
