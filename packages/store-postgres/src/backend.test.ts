// PostgresBackend / PostgresTenantStore: what is checked when a store is opened, transactions,
// the tenant's advisory lock, the storage format and the seal each transaction reads (the ownership
// epoch row left as made), a read's snapshot, and a connection that goes away before, during and at
// the commit (02-architecture §7, §8).

import {
  META_KEYS,
  OLDEST_UPGRADABLE_FORMAT,
  type PurgeOutcome,
  PurgePermissionError,
  type ResidueGrant,
  SESSION_SETTINGS,
  STORAGE_FORMAT_VERSION,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  BUILTIN_LOCALE,
  DATABASE_NAME,
  PostgresBackend,
  type PostgresBackendOptions,
  type PostgresTenantStore,
  SERVER_MAJOR,
  serverMajor,
  WRITE_LOCK,
} from "./backend.ts";
import { Connection, type PostgresCell } from "./connection.ts";
import { PostgresStoreError } from "./errors.ts";
import { CELL, cellOf, testCell, testPostgres } from "./testing/test-postgres.fixture.ts";

const T = 60_000;

/** A residue clean-up's outcome as one word: `done`, or why it was not done. */
function outcomeOf(r: unknown): unknown {
  if (typeof r !== "object" || r === null || !("ok" in r)) return r;
  return r.ok === true ? "done" : (r as { why?: unknown }).why;
}
/** When a holder of the clean-up's wait began, as the outcome gives it: ISO 8601, in UTC. */
const ISO_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/;
/** A `snapshot_timeout` outcome whose holders include one like `holder`. */
const heldBy = (holder: Record<string, unknown>) => ({
  ok: false,
  why: "snapshot_timeout",
  holders: expect.arrayContaining([expect.objectContaining(holder)]),
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PostgresStoreError) return e.code;
    throw e;
  }
  return "no error";
}

describe("the parts that need no server", () => {
  it("a server's major version, from its version number", () => {
    expect(serverMajor(180007)).toBe(18);
    expect(serverMajor(180000)).toBe(18);
    expect(serverMajor(170012)).toBe(17);
    expect(serverMajor(190001)).toBe(19);
    expect(SERVER_MAJOR).toBe(18);
  });

  it("a database name: lower-case letters, digits and _, a letter first, 63 at most", () => {
    for (const ok of ["t", "tenant_01", `a${"b".repeat(62)}`]) {
      expect(DATABASE_NAME.test(ok), ok).toBe(true);
    }
    for (const bad of [
      "",
      "1t",
      "_t",
      "T",
      "t-1",
      't"',
      "t t",
      "t;drop",
      `a${"b".repeat(63)}`,
      "té",
    ]) {
      expect(DATABASE_NAME.test(bad), bad).toBe(false);
    }
  });

  it("refuses a reference it cannot open, before any connection", async () => {
    const backend = new PostgresBackend({ cells: { here: { host: "127.0.0.1", user: "u" } } });
    await expect(backend.open({ kind: "pglite", dir: "/x" }, {})).rejects.toThrow(TypeError);
    expect(await codeOf(backend.open({ kind: "postgres", database: "t", cell: "there" }, {}))).toBe(
      "unknown_cell",
    );
    // A name of Object.prototype is no cell.
    expect(
      await codeOf(backend.open({ kind: "postgres", database: "t", cell: "constructor" }, {})),
    ).toBe("unknown_cell");
    expect(
      await codeOf(backend.open({ kind: "postgres", database: 'T"; DROP', cell: "here" }, {})),
    ).toBe("bad_database_name");
  });

  // Not a test of what an authentication failure says: that takes a server that asks for a
  // password, and a connection that is refused carries none.
  it("a server that is not there: connection_failed, with nothing of the cell's password in it", async () => {
    const backend = new PostgresBackend({
      cells: {
        // A port nothing listens on.
        here: {
          host: "127.0.0.1",
          port: 1,
          user: "u",
          password: "s3cret-pw",
          connectTimeoutMs: 2000,
        },
      },
    });
    const e = await backend
      .open({ kind: "postgres", database: "t", cell: "here" }, { create: true })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(PostgresStoreError);
    expect((e as PostgresStoreError).code).toBe("connection_failed");
    expect(`${(e as Error).message} ${String((e as Error).cause)}`).not.toContain("s3cret-pw");
  });

  it("a test URL: host or socket directory, port, user, password, maintenance database", () => {
    expect(cellOf("postgres://u:p%40ss@db.example:6543/maint")).toEqual({
      host: "db.example",
      port: 6543,
      user: "u",
      password: "p@ss",
      maintenanceDatabase: "maint",
    });
    expect(cellOf("postgres:///postgres?host=/tmp&user=someone")).toEqual({
      host: "/tmp",
      user: "someone",
      maintenanceDatabase: "postgres",
    });
  });
});

const cell = testCell();

describe.skipIf(cell === undefined)("against a server", () => {
  const pg = testPostgres(cell);

  /**
   * The server processes left on `db` once its connections were closed: a server process ends a
   * moment after its client closed the connection, and its row in pg_stat_activity stays until then,
   * so the count is taken again until it is none, for at most 10 s. A connection never closed stays
   * counted.
   */
  async function connectionsLeft(db: string): Promise<number | undefined> {
    const count = async () =>
      (await pg.admin("SELECT count(*)::int4 AS n FROM pg_stat_activity WHERE datname = $1", [db]))
        .rows[0]?.["n"] as number | undefined;
    const until = Date.now() + 10_000;
    let n = await count();
    while (n !== 0 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 50));
      n = await count();
    }
    return n;
  }
  const { backend } = pg;

  async function withStore<T>(db: string, f: (s: PostgresTenantStore) => Promise<T>): Promise<T> {
    const s = await backend.open(pg.ref(db), { create: true });
    try {
      return await f(s);
    } finally {
      await s.close();
    }
  }

  const count = (s: PostgresTenantStore, table: string) =>
    s.read(async (tx) => {
      const r = await tx.query<{ n: number }>(`SELECT count(*)::int4 AS n FROM ${table}`);
      return r.rows[0]?.n;
    });

  const epochIn = async (db: string) =>
    Number(
      (await pg.sql(db, "SELECT value FROM meta WHERE key = $1", [META_KEYS.ownershipEpoch]))
        .rows[0]?.["value"],
    );

  /** The server process of the store's connection. */
  const backendPid = (s: PostgresTenantStore) =>
    s.read(
      async (tx) => (await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]?.p,
    );

  it(
    "tells the cell's cluster apart by its system identifier, the one pg_control_system() gives",
    async () => {
      const id = await backend.clusterIdentity(pg.ref("unused").cell);
      expect(id.by).toBe("system_identifier");
      const r = await pg.sql(
        "postgres",
        "SELECT system_identifier::text AS id FROM pg_control_system()",
      );
      expect(id.value).toBe(r.rows[0]?.["id"]);
    },
    T,
  );

  describe("opening", () => {
    it(
      "creates the database with the fixed encoding and locale, and the storage in it",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          expect(s.formatVersion).toBe(STORAGE_FORMAT_VERSION);
          expect([s.database, s.cell]).toEqual([db, CELL]);
        });
        const d = (
          await pg.admin(
            `SELECT pg_encoding_to_char(encoding) AS enc, datlocprovider::text AS provider,
                    datlocale AS locale, datcollate AS collate
             FROM pg_database WHERE datname = $1`,
            [db],
          )
        ).rows[0];
        expect(d).toEqual({ enc: "UTF8", provider: "b", locale: BUILTIN_LOCALE, collate: "C" });
        const meta = await pg.sql(db, "SELECT key, value FROM meta ORDER BY key");
        expect(Object.fromEntries(meta.rows.map((r) => [r["key"], r["value"]]))).toEqual({
          [META_KEYS.storageFormat]: String(STORAGE_FORMAT_VERSION),
          // The local mode's epoch row, as made: an opening here neither reads nor raises it.
          [META_KEYS.ownershipEpoch]: "0",
          [META_KEYS.sessionSettings]: JSON.stringify(SESSION_SETTINGS),
        });
        const tables = await pg.sql(
          db,
          "SELECT count(*)::int4 AS n FROM pg_tables WHERE schemaname = 'public'",
        );
        expect(tables.rows[0]?.["n"]).toBeGreaterThan(5);
      },
      T,
    );

    it(
      "the fixed session settings and this backend's own are set on the store's connection",
      async () => {
        await withStore(pg.name(), async (s) => {
          const r = await s.read((tx) =>
            tx.query(`SELECT current_setting('TimeZone') AS tz, current_setting('DateStyle') AS ds,
              current_setting('IntervalStyle') AS iv, current_setting('extra_float_digits') AS fd,
              current_setting('standard_conforming_strings') AS scs,
              current_setting('client_encoding') AS ce, current_setting('lc_numeric') AS n,
              current_setting('lc_monetary') AS m, current_setting('lc_time') AS t,
              current_setting('default_transaction_isolation') AS iso`),
          );
          expect(r.rows[0]).toEqual({
            tz: "UTC",
            ds: "ISO, YMD",
            iv: "iso_8601",
            fd: "3",
            scs: "on",
            ce: "UTF8",
            n: "C",
            m: "C",
            t: "C",
            iso: "read committed",
          });
        });
      },
      T,
    );

    it(
      "opening again keeps the data and leaves the epoch row as made; without create too",
      async () => {
        const db = pg.name();
        await withStore(db, (s) =>
          s.write((tx) => tx.exec("CREATE TABLE t (x INT); INSERT INTO t VALUES (1)")),
        );
        const s = await backend.open(pg.ref(db), {});
        try {
          expect(await epochIn(db)).toBe(0);
          expect(await count(s, "t")).toBe(1);
        } finally {
          await s.close();
        }
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    it(
      "no database, or an empty one, and create not asked: store_not_found; nothing is made",
      async () => {
        const missing = pg.name();
        expect(await codeOf(backend.open(pg.ref(missing), {}))).toBe("store_not_found");
        const there = await pg.admin(
          "SELECT count(*)::int4 AS n FROM pg_database WHERE datname = $1",
          [missing],
        );
        expect(there.rows[0]?.["n"]).toBe(0);

        const empty = pg.name();
        await pg.admin(
          `CREATE DATABASE "${empty}" TEMPLATE template0 ENCODING 'UTF8'
             LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C'`,
        );
        expect(await codeOf(backend.open(pg.ref(empty), {}))).toBe("store_not_found");
        // With create, an empty database made by someone else (the control plane) is filled.
        await withStore(empty, async (s) => expect(s.formatVersion).toBe(STORAGE_FORMAT_VERSION));
      },
      T,
    );

    it(
      "a database that holds something else: not_a_store, with or without create, and left as it is",
      async () => {
        const db = pg.name();
        await pg.admin(
          `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8'
             LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C'`,
        );
        await pg.sql(db, "CREATE TABLE theirs (x INT)");
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("not_a_store");
        expect(await codeOf(backend.open(pg.ref(db), { create: true }))).toBe("not_a_store");
        const t = await pg.sql(db, "SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
        expect(t.rows.map((r) => r["tablename"])).toEqual(["theirs"]);
      },
      T,
    );

    it(
      "another encoding: bad_encoding; another locale: bad_collation",
      async () => {
        const latin = pg.name();
        await pg.admin(
          `CREATE DATABASE "${latin}" TEMPLATE template0 ENCODING 'LATIN1' LOCALE 'C'`,
        );
        expect(await codeOf(backend.open(pg.ref(latin), { create: true }))).toBe("bad_encoding");

        const libc = pg.name();
        await pg.admin(
          `CREATE DATABASE "${libc}" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER libc LOCALE 'C'`,
        );
        expect(await codeOf(backend.open(pg.ref(libc), { create: true }))).toBe("bad_collation");

        const builtinC = pg.name();
        await pg.admin(
          `CREATE DATABASE "${builtinC}" TEMPLATE template0 ENCODING 'UTF8'
             LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C' LOCALE 'C'`,
        );
        expect(await codeOf(backend.open(pg.ref(builtinC), { create: true }))).toBe(
          "bad_collation",
        );

        // The builtin locale as asked, but the C library's character type the cluster's own:
        // a database made elsewhere. (Nothing to see where the cluster's is C too.)
        const cluster = (
          await pg.admin("SELECT datctype FROM pg_database WHERE datname = 'template1'")
        ).rows[0]?.["datctype"] as string;
        if (cluster !== "C") {
          const mixed = pg.name();
          await pg.admin(
            `CREATE DATABASE "${mixed}" TEMPLATE template0 ENCODING 'UTF8'
               LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LC_COLLATE 'C' LC_CTYPE '${cluster}'`,
          );
          expect(await codeOf(backend.open(pg.ref(mixed), { create: true }))).toBe("bad_collation");
        }
      },
      T,
    );

    it(
      "a database or a role with a search path and a bytea output of its own: the storage is in public, bytes are read right",
      async () => {
        const db = pg.name();
        await pg.admin(
          `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8'
             LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C'`,
        );
        await pg.sql(db, "CREATE SCHEMA elsewhere");
        // For every session on this database, and once more for this role on it.
        await pg.admin(`ALTER DATABASE "${db}" SET search_path = elsewhere`);
        await pg.admin(`ALTER DATABASE "${db}" SET bytea_output = 'escape'`);
        await pg.admin(
          `ALTER ROLE CURRENT_USER IN DATABASE "${db}" SET search_path = elsewhere, public`,
        );
        // What a plain session gets there now.
        const plain = await pg.sql(
          db,
          "SELECT current_setting('search_path') AS p, '\\x00ff41'::bytea::text AS b",
        );
        expect(plain.rows[0]).toEqual({ p: "elsewhere, public", b: "\\000\\377A" });

        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE made_by_a_write (x INT)"));
          const r = await s.read((tx) =>
            tx.query(
              `SELECT current_setting('search_path') AS p, '\\x00ff41'::bytea AS b,
              $1::bytea AS back`,
              [new Uint8Array([0, 255, 65])],
            ),
          );
          expect(r.rows[0]).toEqual({
            p: "public",
            b: new Uint8Array([0, 255, 65]),
            back: new Uint8Array([0, 255, 65]),
          });
        });
        const where = await pg.sql(
          db,
          `SELECT schemaname, count(*)::int4 AS n FROM pg_tables
           WHERE schemaname IN ('public', 'elsewhere') GROUP BY schemaname`,
        );
        expect(where.rows.map((r) => r["schemaname"])).toEqual(["public"]);
        expect(
          (await pg.sql(db, "SELECT to_regclass('public.meta') IS NOT NULL AS ok")).rows[0],
        ).toEqual({ ok: true });
        expect(
          (await pg.sql(db, "SELECT to_regclass('public.made_by_a_write') IS NOT NULL AS ok"))
            .rows[0],
        ).toEqual({ ok: true });
        // Opened again, it is found where it was made.
        await withStore(db, async (s) => expect(s.formatVersion).toBe(STORAGE_FORMAT_VERSION));
      },
      T,
    );

    it(
      "the storage format: older, newer, not a number; the epoch row untouched",
      async () => {
        const db = pg.name();
        await withStore(db, async () => {});
        const set = (v: string) =>
          pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [v, META_KEYS.storageFormat]);
        await set(String(OLDEST_UPGRADABLE_FORMAT - 1));
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("format_too_old");
        await set(String(STORAGE_FORMAT_VERSION + 1));
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("format_too_new");
        await set("two");
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("not_a_store");
        await pg.sql(db, "DELETE FROM meta WHERE key = $1", [META_KEYS.storageFormat]);
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("not_a_store");
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    it(
      "created with other fixed session settings: session_settings_mismatch; the epoch row untouched",
      async () => {
        const db = pg.name();
        await withStore(db, async () => {});
        await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
          JSON.stringify(["SET TIME ZONE 'Asia/Shanghai'"]),
          META_KEYS.sessionSettings,
        ]);
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("session_settings_mismatch");
        await pg.sql(db, "DELETE FROM meta WHERE key = $1", [META_KEYS.sessionSettings]);
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("session_settings_mismatch");
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    it(
      "two openers creating the same tenant at once: one storage, both open",
      async () => {
        const db = pg.name();
        const [a, b] = await Promise.all([
          backend.open(pg.ref(db), { create: true }),
          backend.open(pg.ref(db), { create: true }),
        ]);
        // Both open, neither taking the tenant from the other.
        expect([a.formatVersion, b.formatVersion]).toEqual([
          STORAGE_FORMAT_VERSION,
          STORAGE_FORMAT_VERSION,
        ]);
        expect(await epochIn(db)).toBe(0);
        await a.close();
        await b.close();
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    /**
     * An empty database, then two openers: one holds the tenant's lock and makes the storage, as
     * `create` does, while this backend's opener, which has seen no storage, waits for the lock.
     * The other makes `meta` and its rows only, all the opener checks for: a commit of the kernel's
     * whole DDL appears to make PostgreSQL reset the waiting connection's catalog caches, which
     * hides a stale answer there. `prepare` changes the database before either connects. Returns
     * the opener's epoch; its store is closed whatever happens.
     */
    async function openedWhileAnotherMadeIt(
      prepare: (db: string) => Promise<unknown> = async () => {},
    ): Promise<{ db: string; opened: number }> {
      const db = pg.name();
      await pg.admin(
        `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8'
           LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8' LOCALE 'C'`,
      );
      await prepare(db);
      const other = await Connection.connect(pg.cell, db);
      let opening: Promise<PostgresTenantStore> | undefined;
      try {
        await other.run("BEGIN ISOLATION LEVEL READ COMMITTED");
        await other.run(`SELECT pg_advisory_xact_lock(${WRITE_LOCK[0]}, ${WRITE_LOCK[1]})`);
        opening = backend.open(pg.ref(db), { create: true });
        const waiting = async () => {
          for (let i = 0; i < 600; i++) {
            const r = await pg.admin(
              `SELECT count(*)::int4 AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
               WHERE l.locktype = 'advisory' AND NOT l.granted AND a.datname = $1`,
              [db],
            );
            if (r.rows[0]?.["n"] === 1) return;
            await new Promise((r) => setTimeout(r, 10));
          }
          throw new Error("the opener never waited for the lock");
        };
        // An opener that fails or opens before it waits ends this with what it did.
        await Promise.race([
          waiting(),
          opening.then(() => {
            throw new Error("the opener opened without waiting for the lock");
          }),
        ]);
        await other.run("CREATE TABLE meta (key text PRIMARY KEY, value text NOT NULL)");
        for (const [k, v] of [
          [META_KEYS.storageFormat, String(STORAGE_FORMAT_VERSION)],
          [META_KEYS.ownershipEpoch, "0"],
          [META_KEYS.sessionSettings, JSON.stringify(SESSION_SETTINGS)],
        ] as const) {
          await other.run("INSERT INTO meta (key, value) VALUES ($1, $2)", [k, v]);
        }
        await other.run("COMMIT");
        return { db, opened: (await opening).formatVersion };
      } finally {
        await other.end();
        // Ending the other connection lets an opener still waiting go on: its store is closed too.
        await opening?.then(
          (s) => s.close(),
          () => {},
        );
      }
    }

    it(
      "an opener that waited for the lock while another made the storage finds it made, and does not make it again",
      async () => {
        const { db, opened } = await openedWhileAnotherMadeIt();
        expect(opened).toBe(STORAGE_FORMAT_VERSION);
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    it(
      "so does one on a database whose default isolation is serializable: the lock's transaction is READ COMMITTED",
      async () => {
        const { db, opened } = await openedWhileAnotherMadeIt((db) =>
          pg.admin(`ALTER DATABASE "${db}" SET default_transaction_isolation = 'serializable'`),
        );
        expect(opened).toBe(STORAGE_FORMAT_VERSION);
        expect(await epochIn(db)).toBe(0);
      },
      T,
    );

    it(
      "a failed open leaves no connection behind",
      async () => {
        const db = pg.name();
        await withStore(db, async () => {});
        await pg.sql(db, "UPDATE meta SET value = '99' WHERE key = $1", [META_KEYS.storageFormat]);
        expect(await codeOf(backend.open(pg.ref(db), {}))).toBe("format_too_new");
        // The open ended its connections.
        expect(await connectionsLeft(db)).toBe(0);
      },
      T,
    );
  });

  describe("transactions", () => {
    it(
      "writes, reads back, and keeps the data across close and reopen",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          const r = await s.write(async (tx) => {
            await tx.exec(
              "CREATE TABLE t (id BIGINT PRIMARY KEY, v TEXT); INSERT INTO t VALUES (1, 'a')",
            );
            const ins = await tx.query("INSERT INTO t VALUES ($1, $2), ($3, $4)", [2, "b", 3, "c"]);
            return ins.affectedRows;
          });
          expect(r).toBe(2);
          expect(await count(s, "t")).toBe(3);
        });
        await withStore(db, async (s) => expect(await count(s, "t")).toBe(3));
      },
      T,
    );

    it(
      "severed, the connection ends at once: the write in progress and the one queued fail, not committed",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (n INT)"));
          let inside!: () => void;
          const started = new Promise<void>((resolve) => {
            inside = resolve;
          });
          const writing = s.write(async (tx) => {
            await tx.query("INSERT INTO t VALUES (1)");
            inside();
            await tx.query("SELECT pg_sleep(10)");
          });
          const queued = s.write((tx) => tx.query("INSERT INTO t VALUES (2)"));
          await started;
          const at = performance.now();
          s.sever();
          expect(await codeOf(writing)).toBe("connection_lost");
          expect(await codeOf(queued)).toBe("connection_lost");
          // Not the sleep's ten seconds: the connection was ended under it.
          expect(performance.now() - at).toBeLessThan(5000);
          expect(s.usable).toBe(false);
        });
        await withStore(db, async (s) => expect(await count(s, "t")).toBe(0));
      },
      T,
    );

    it(
      "reads and writes take turns in the order they were asked",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE log (n INT)"));
          const seen: number[] = [];
          const jobs = [0, 1, 2, 3, 4, 5].map((n) =>
            n % 2 === 0
              ? s.write(async (tx) => {
                  await new Promise((r) => setTimeout(r, 30 - n * 5));
                  await tx.query("INSERT INTO log VALUES ($1)", [n]);
                  seen.push(n);
                })
              : s.read(async (tx) => {
                  const r = await tx.query<{ n: number }>("SELECT count(*)::int4 AS n FROM log");
                  seen.push(n);
                  // Each read sees exactly the writes asked before it.
                  expect(r.rows[0]?.n).toBe((n + 1) / 2);
                }),
          );
          await Promise.all(jobs);
          expect(seen).toEqual([0, 1, 2, 3, 4, 5]);
        });
      },
      T,
    );

    it(
      "rolls back when the callback throws, and rejects with the callback's error",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
          const boom = new Error("boom");
          await expect(
            s.write(async (tx) => {
              await tx.query("INSERT INTO t VALUES (1)");
              throw boom;
            }),
          ).rejects.toBe(boom);
          expect(await count(s, "t")).toBe(0);
          // The store goes on.
          await s.write((tx) => tx.query("INSERT INTO t VALUES (2)"));
          expect(await count(s, "t")).toBe(1);
        });
      },
      T,
    );

    it(
      "a statement refused after a savepoint, the savepoint gone back to: commits what is left",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT PRIMARY KEY)"));
          await s.write(async (tx) => {
            await tx.query("INSERT INTO t VALUES (1)");
            await tx.query("SAVEPOINT a");
            await tx.query("INSERT INTO t VALUES (2)");
            await tx.query("SELECT 1 / 0").catch(() => {});
            await tx.query("ROLLBACK TO SAVEPOINT a");
            await tx.query("INSERT INTO t VALUES (3)");
          });
          expect(await count(s, "t")).toBe(2);
          // One refused after going back is not forgiven by it.
          expect(
            await codeOf(
              s.write(async (tx) => {
                await tx.query("SAVEPOINT a");
                await tx.query("ROLLBACK TO SAVEPOINT a");
                await tx.query("SELECT 1 / 0").catch(() => {});
              }),
            ),
          ).toBe("transaction_failed");
          // Nor one refused before the savepoint could be set: there is nothing to go back to.
          expect(
            await codeOf(
              s.write(async (tx) => {
                await tx.query("INSERT INTO t VALUES (4)");
                await tx.query("SELECT 1 / 0").catch(() => {});
                await tx.query("SAVEPOINT a").catch(() => {});
                await tx.query("ROLLBACK TO SAVEPOINT a").catch(() => {});
              }),
            ),
          ).toBe("transaction_failed");
          expect(await count(s, "t")).toBe(2);
          // Nor a connection that ended after it was set.
          expect(
            await codeOf(
              s.write(async (tx) => {
                await tx.query("INSERT INTO t VALUES (5)");
                await tx.query("SAVEPOINT a");
                await tx.query("SELECT pg_terminate_backend(pg_backend_pid())").catch(() => {});
                await tx.query("ROLLBACK TO SAVEPOINT a").catch(() => {});
              }),
            ),
          ).toBe("connection_lost");
        });
      },
      T,
    );

    it(
      "a refused statement carries its SQLSTATE; the transaction is not committed even if the callback swallowed it",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT PRIMARY KEY)"));
          let seen: unknown;
          expect(
            await codeOf(
              s.write(async (tx) => {
                await tx.query("INSERT INTO t VALUES (1)");
                await tx.query("SELECT 1 / 0").catch((e: unknown) => {
                  seen = e;
                });
              }),
            ),
          ).toBe("transaction_failed");
          expect(seen).toBeInstanceOf(PostgresStoreError);
          expect((seen as PostgresStoreError).code).toBe("query_failed");
          expect((seen as PostgresStoreError).sqlState).toBe("22012");
          expect(await count(s, "t")).toBe(0);

          // In a script too, and in a read.
          expect(
            await codeOf(
              s.write((tx) => tx.exec("INSERT INTO t VALUES (1); SELECT 1 / 0").catch(() => {})),
            ),
          ).toBe("transaction_failed");
          expect(await count(s, "t")).toBe(0);
          expect(
            await codeOf(
              s.read((tx) =>
                tx.query("SELECT 1 / 0").then(
                  () => {},
                  () => {},
                ),
              ),
            ),
          ).toBe("transaction_failed");
          const dup = await s
            .write(async (tx) => {
              await tx.query("INSERT INTO t VALUES (1), (1)");
            })
            .catch((e: unknown) => e);
          expect((dup as PostgresStoreError).sqlState).toBe("23505");
        });
      },
      T,
    );

    it(
      "a transaction's handle is of no use once the transaction has finished",
      async () => {
        await withStore(pg.name(), async (s) => {
          let kept: {
            query: (sql: string) => Promise<unknown>;
            exec: (sql: string) => Promise<void>;
          };
          await s.write(async (tx) => {
            kept = tx;
          });
          // biome-ignore lint/style/noNonNullAssertion: assigned in the callback above
          await expect(kept!.query("SELECT 1")).rejects.toThrow("already finished");
          // biome-ignore lint/style/noNonNullAssertion: assigned in the callback above
          await expect(kept!.exec("SELECT 1")).rejects.toThrow("already finished");
        });
      },
      T,
    );

    it(
      "a read is read-only, and what it tried is not there",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
          const e = await s
            .read((tx) =>
              (tx as unknown as { exec: (q: string) => Promise<void> }).exec(
                "INSERT INTO t VALUES (1)",
              ),
            )
            .catch((x: unknown) => x);
          expect((e as PostgresStoreError).sqlState).toBe("25006");
          expect(await count(s, "t")).toBe(0);
        });
      },
      T,
    );

    it(
      "a read sees one state throughout: what another connection commits meanwhile does not show",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT); INSERT INTO t VALUES (1)"));
          const n = (tx: {
            query: typeof count extends never
              ? never
              : (sql: string) => Promise<{ rows: readonly unknown[] }>;
          }) => tx.query("SELECT x FROM t ORDER BY x").then((r) => r.rows.length);
          const inRead = await s.read(async (tx) => {
            const before = await n(tx);
            // Another process (a new owner, say) commits while this read is open.
            await pg.sql(db, "INSERT INTO t VALUES (2)");
            const after = await n(tx);
            const again = (await tx.query("SELECT count(*)::int4 AS c FROM t")).rows[0]?.["c"];
            return [before, after, again];
          });
          expect(inRead).toEqual([1, 1, 1]);
          // The next read sees it.
          expect(await count(s, "t")).toBe(2);
        });
      },
      T,
    );

    it(
      "a write holds the tenant's advisory lock until it ends; a read holds none",
      async () => {
        const db = pg.name();
        const tryLock = async () =>
          (
            await pg.sql(
              db,
              `SELECT pg_try_advisory_lock(${WRITE_LOCK[0]}, ${WRITE_LOCK[1]}) AS got`,
            )
          ).rows[0]?.["got"];
        await withStore(db, async (s) => {
          expect(await s.write(() => tryLock())).toBe(false);
          expect(await s.read(() => tryLock())).toBe(true);
          expect(await tryLock()).toBe(true);
        });
      },
      T,
    );

    it(
      "statements a transaction asks for at once run one after another, and answer in order",
      async () => {
        await withStore(pg.name(), async (s) => {
          // The earlier ones take longer: answers out of order would show.
          const got = await s.read((tx) =>
            Promise.all(
              [0, 1, 2, 3, 4].map(
                async (i) =>
                  (
                    await tx.query<{ i: number }>(
                      `SELECT ${i}::int4 AS i FROM pg_sleep(${(4 - i) * 0.02})`,
                    )
                  ).rows[0]?.i,
              ),
            ),
          );
          expect(got).toEqual([0, 1, 2, 3, 4]);
        });
      },
      T,
    );

    it(
      "snapshot is not in this version, as on PGlite",
      async () => {
        await withStore(pg.name(), async (s) => {
          await expect(s.snapshot()).rejects.toThrow("not implemented");
        });
      },
      T,
    );
  });

  // A write takes the tenant's lock first and reads after it. Its transaction is READ COMMITTED
  // whatever the database's default, so each statement after the wait sees what was committed
  // during it; at REPEATABLE READ the snapshot would be the lock statement's, from before the wait.
  // The in-place residue clean-up (02-architecture §7 «How residue is cleaned up», «Privileges residue cleanup needs on PostgreSQL»).
  // That it leaves no deleted text on disk is experiment 7's: these tests cannot read the server's
  // files. Here: what it returns, what it waits for, what it refuses.
  /**
   * The clean-up of table `notes` until done, tried again a second apart for at most two minutes:
   * the run's other files' write transactions, of any database, hold every clean-up on the
   * instance, one of them for most of a minute at times.
   */
  async function doneSoon(s: PostgresTenantStore) {
    const until = performance.now() + 120_000;
    let r = await s.purgeResidue(["notes"]);
    while (!r.ok && r.why === "snapshot_timeout" && performance.now() < until) {
      await new Promise((f) => setTimeout(f, 1000));
      r = await s.purgeResidue(["notes"]);
    }
    return r;
  }

  describe("purgeResidue", () => {
    // A CHECKPOINT and VACUUM FULL wait on the whole instance's work: with the other test files
    // writing to it at once, they take far longer than alone.
    const TP = 240_000;
    /** Done, or not done for a snapshot held on: the server's other work decides which. */
    const OUTCOMES = ["done", "snapshot_timeout"];
    const quick = new PostgresBackend({ cells: { [CELL]: pg.cell }, purgeSnapshotWaitMs: 300 });
    /** The store's database with a table `notes`, rows written and deleted. */
    async function withNotes<T>(
      b: PostgresBackend,
      f: (s: PostgresTenantStore, db: string) => Promise<T>,
    ): Promise<T> {
      const db = pg.name();
      const s = await b.open(pg.ref(db), { create: true });
      try {
        await s.write(async (tx) => {
          await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
          await tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)");
        });
        await s.write((tx) => tx.exec("DELETE FROM notes"));
        return await f(s, db);
      } finally {
        await s.close();
      }
    }
    /** What the role and the instance allow, read apart from the store. */
    async function expectedMode(db: string) {
      const r = await pg.sql(
        db,
        `SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su,
           current_setting('wal_recycle') = 'off' AS off`,
      );
      return r.rows[0] as { su: boolean; off: boolean };
    }

    it(
      "every step runs; residueMode as the role's grants and the instance's wal_recycle say",
      async () => {
        await withNotes(quick, async (s, db) => {
          const { su, off } = await expectedMode(db);
          if (su) {
            expect(s.residueMode).toEqual(
              off ? "in_place" : { inPlace: false, missing: ["wal_recycle"] },
            );
            // Every step ran: no statement threw. Alone on the server it is done ({ ok: true });
            // sessions of no database (the run's other files) may keep it from being so. With
            // wal_recycle on, the steps on the database alone: purge_permission after them.
            const r = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            if (off || !(r instanceof Error)) expect(OUTCOMES).toContain(outcomeOf(r));
            else
              expect(r instanceof PurgePermissionError ? [r.step, r.missing] : r).toEqual([
                "grants",
                ["wal_recycle"],
              ]);
          } else {
            expect(s.residueMode).not.toBe("in_place");
          }
        });
      },
      TP,
    );

    it(
      "a table the deletion emptied, whose statistics ANALYZE leaves as they were: cleared, gone from pg_stats and from pg_statistic's file",
      async (ctx) => {
        const db = pg.name();
        const marker = `XSTATS_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
        const s = await quick.open(pg.ref(db), { create: true });
        try {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          await s.write(async (tx) => {
            await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
            await tx.exec(
              `INSERT INTO notes (body) SELECT '${marker}' FROM generate_series(1, 300)`,
            );
            await tx.exec("ANALYZE notes");
          });
          await s.write((tx) => tx.exec("DELETE FROM notes"));
          expect(await doneSoon(s)).toEqual({ ok: true });
          const stats = await pg.sql(
            db,
            "SELECT count(*)::int AS n FROM pg_stats WHERE tablename = 'notes' AND attname = 'body'",
          );
          await pg.sql(db, "CHECKPOINT");
          const file = await pg.sql(
            db,
            `SELECT position(convert_to($1, 'UTF8')
               in pg_read_binary_file(pg_relation_filepath('pg_statistic'))) > 0 AS found`,
            [marker],
          );
          expect({ stats: stats.rows[0]?.["n"], found: file.rows[0]?.["found"] }).toEqual({
            stats: 0,
            found: false,
          });
        } finally {
          await s.close();
        }
      },
      TP,
    );

    it(
      "a second clean-up asked while one runs on the same store: refused, the first goes on",
      async () => {
        await withNotes(quick, async (s) => {
          const first = s.purgeResidue(["notes"]).catch((e: unknown) => e);
          await expect(s.purgeResidue(["notes"])).rejects.toThrow(/a clean-up is running/);
          // Gone on to its end: with wal_recycle on, the log left.
          const r = await first;
          if (r instanceof PurgePermissionError) expect(r.missing).toEqual(["wal_recycle"]);
          else expect(OUTCOMES).toContain(outcomeOf(r));
        });
      },
      TP,
    );

    it(
      "one tenant rewriting at a time in a process: another waits its turn, lets go when it does not come, and goes on once the first only waits",
      async () => {
        let held = "";
        let at = (_step: string) => {};
        let go = () => {};
        const reached = (step: string) => {
          held = step;
          const gate = new Promise<void>((f) => {
            go = f;
          });
          const there = new Promise<void>((f) => {
            at = (x) => {
              if (x === step) f();
            };
          });
          return { gate, there };
        };
        let current = reached("rewrite");
        const one = new PostgresBackend({
          cells: { [CELL]: pg.cell },
          purgeBeforeStep: async (step) => {
            if (step !== held) return;
            at(step);
            await current.gate;
          },
        });
        const two = new PostgresBackend({
          cells: { [CELL]: pg.cell },
          purgeSnapshotWaitMs: 2_000,
          rewriteTurnWaitMs: 300,
        });
        await withNotes(one, async (a, dbA) => {
          await withNotes(two, async (b, dbB) => {
            const file = async (db: string) =>
              (await pg.sql(db, "SELECT pg_relation_filenode('public.notes')::text AS f"))
                .rows[0]?.["f"];
            const [wasA, wasB] = [await file(dbA), await file(dbB)];
            const settled = (p: Promise<PurgeOutcome>) => p.catch((e: unknown) => e);
            const first = settled(a.purgeResidue(["notes"]));
            await current.there;
            expect(await settled(b.purgeResidue(["notes"]))).toEqual({ ok: false, why: "in_line" });
            // Going down while in line: at once.
            const stop = new AbortController();
            const stopped = settled(b.purgeResidue(["notes"], { signal: stop.signal }));
            setTimeout(() => stop.abort(), 100);
            expect(await stopped).toEqual({ ok: false, why: "stopped" });
            expect(await file(dbB)).toBe(wasB);
            // The turn was never B's, and B still reads and writes meanwhile.
            await b.write((tx) => tx.exec("INSERT INTO notes (body) VALUES ('meanwhile')"));
            held = "";
            go();
            await first;
            expect(await file(dbA)).not.toBe(wasA);
            // The first held in a wait holds no turn: the second rewrites.
            current = reached("wait_snapshots");
            const waiting = settled(a.purgeResidue(["notes"]));
            await current.there;
            await settled(b.purgeResidue(["notes"]));
            expect(await file(dbB)).not.toBe(wasB);
            held = "";
            go();
            await waiting;
          });
        });
      },
      TP,
    );

    it(
      "a name that is not one of this database's tables: refused",
      async () => {
        await withNotes(backend, async (s) => {
          await expect(s.purgeResidue(["notes", "pg_class"])).rejects.toThrow(
            /not tables of this database: pg_class/,
          );
        });
      },
      TP,
    );

    it(
      "another session of this database holding a snapshot past the wait: not done (snapshot_timeout)",
      async () => {
        await withNotes(quick, async (s, db) => {
          const other = await Connection.connect(pg.cell, db);
          try {
            await other.run("BEGIN ISOLATION LEVEL REPEATABLE READ");
            // A snapshot, and no lock on the table the clean-up rewrites (which it would wait for).
            await other.run("SELECT count(*) FROM pg_class");
            if (!(await expectedMode(db)).off) return;
            const pid = (await other.run("SELECT pg_backend_pid() AS pid")).rows[0]?.["pid"];
            // Named, for the operator to find: its database, its process, when it began.
            expect(await s.purgeResidue(["notes"])).toEqual(
              heldBy({ kind: "session", database: db, pid, since: expect.stringMatching(ISO_UTC) }),
            );
            await other.run("COMMIT");
            if ((await expectedMode(db)).su) {
              expect(outcomeOf(await doneSoon(s))).not.toBe("snapshot_timeout");
            }
          } finally {
            await other.end();
          }
        });
      },
      TP,
    );

    it(
      "another session holding a lock on a table it rewrites: not done (lock_timeout) within the bound, a write queued meanwhile not held",
      async (ctx) => {
        const LOCK_WAIT_MS = 500;
        const bounded = new PostgresBackend({
          cells: { [CELL]: pg.cell },
          purgeSnapshotWaitMs: 300,
          purgeLockWaitMs: LOCK_WAIT_MS,
        });
        await withNotes(bounded, async (s, db) => {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          // A read in READ COMMITTED that has read the table: its lock held to its end, and no
          // snapshot between its statements, so nothing for the clean-up's wait to wait for.
          const other = await Connection.connect(pg.cell, db);
          try {
            await other.run("BEGIN");
            await other.run("LOCK TABLE notes IN ACCESS SHARE MODE");
            /** The clean-up's VACUUM FULL waiting for that lock, as the server shows it. */
            const waiting = async () =>
              (
                await pg.sql(
                  db,
                  `SELECT count(*)::int AS n FROM pg_locks
                   WHERE relation = 'notes'::regclass AND mode = 'AccessExclusiveLock' AND NOT granted`,
                )
              ).rows[0]?.["n"] === 1;
            /** The session's lock_timeout as a tenant transaction sees it, with a row written. */
            const write = () =>
              s.write(async (tx) => {
                await tx.exec("INSERT INTO notes (body) VALUES ('kept')");
                return (
                  await tx.query<{ v: string }>("SELECT current_setting('lock_timeout') AS v")
                ).rows[0]?.v;
              });
            // The run's other files' transactions may keep the first wait from ending, at times for
            // most of a minute (as for `doneSoon`): tried again a second apart until a deadline.
            const until = performance.now() + 120_000;
            for (;;) {
              const at = performance.now();
              let settled = false;
              const purge = s.purgeResidue(["notes"]).finally(() => {
                settled = true;
              });
              while (!settled && !(await waiting())) await new Promise((f) => setTimeout(f, 20));
              if (settled) {
                const r = await purge;
                // Over before the poll saw the lock wait (a loaded machine): the bound reached all
                // the same, and reset after it.
                if (!r.ok && r.why === "lock_timeout") {
                  expect(r).toEqual({ ok: false, why: "lock_timeout", step: "rewrite" });
                  expect(performance.now() - at).toBeLessThan(15_000);
                  expect(await write()).toBe("0");
                  break;
                }
                expect(outcomeOf(r)).toBe("snapshot_timeout");
                if (performance.now() >= until)
                  throw new Error(`the first wait held until the deadline: ${JSON.stringify(r)}`);
                await new Promise((f) => setTimeout(f, 1000));
                continue;
              }
              // Queued behind the waiting VACUUM FULL: done once it gave up, the lock still held,
              // and with the session's lock_timeout as it was.
              const queued = write();
              // Without the bound it waits for the other session, which only ends after this.
              const r = await Promise.race([
                purge,
                new Promise((f) => setTimeout(() => f("still waiting"), 20_000)),
              ]);
              expect(r).toEqual({ ok: false, why: "lock_timeout", step: "rewrite" });
              expect(performance.now() - at).toBeLessThan(15_000);
              expect(await queued).toBe("0");
              break;
            }
          } finally {
            await other.run("COMMIT").catch(() => {});
            await other.end();
          }
        });
      },
      TP,
    );

    /**
     * Whether the deleted rows' text is in table `notes`' file as the server has it on disk: read
     * through the server, which takes a superuser (undefined otherwise). VACUUM FULL writes the new
     * file directly; a CHECKPOINT first writes out what is still in shared buffers.
     */
    async function onDisk(db: string): Promise<boolean | undefined> {
      if (!(await expectedMode(db)).su) return undefined;
      await pg.sql(db, "CHECKPOINT");
      const r = await pg.sql(
        db,
        `SELECT position(convert_to('gone', 'UTF8')
           in pg_read_binary_file(pg_relation_filepath('notes'))) > 0 AS found`,
      );
      return (r.rows[0] as { found: boolean }).found;
    }

    it(
      "a snapshot from before the deletion, of a session that read no table the clean-up rewrites: not done until it is let go, then the text is not in the file",
      async (ctx) => {
        const other: { conn?: Connection } = {};
        const db = pg.name();
        const s = await quick.open(pg.ref(db), { create: true });
        try {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          await s.write(async (tx) => {
            await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
            await tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)");
          });
          // A snapshot from before the deletion, of a session that has not read `notes` (reading it
          // would hold a lock the rewrite waits for).
          other.conn = await Connection.connect(pg.cell, db);
          await other.conn.run("BEGIN ISOLATION LEVEL REPEATABLE READ");
          await other.conn.run("SELECT count(*) FROM pg_class");
          await s.write((tx) => tx.exec("DELETE FROM notes"));
          // Held: the first wait runs out, before any rewrite.
          expect(outcomeOf(await s.purgeResidue(["notes"]))).toBe("snapshot_timeout");
          // Let go: done, and the text is not in the file.
          await other.conn.run("COMMIT");
          expect(await doneSoon(s)).toEqual({ ok: true });
          expect(await onDisk(db)).toBe(false);
        } finally {
          await other.conn?.run("ROLLBACK").catch(() => {});
          await other.conn?.end();
          await s.close();
        }
      },
      TP,
    );

    it(
      "snapshots that began after what each wait is for (the deletion, ANALYZE) do not hold it: done",
      async (ctx) => {
        const db = pg.name();
        // One that begins once the first wait has taken its reference (so after the deletion),
        // held through the tables' rewrite and let go before ANALYZE (whose dead statistics rows it
        // could still see); one that begins after the second wait, held through the rewrite of
        // pg_statistic and past the end. Neither may hold a wait. The first is begun only when its
        // xmin is no older than the next transaction ID at that moment, which is past the wait's
        // reference: begun earlier, while another file's transaction runs, its xmin would fall
        // between the deletion and the reference, and the count (conservative: older than the
        // reference) would take it as a holder. The run's other files' write transactions, of any
        // database, hold every clean-up on the instance, one of them past a whole wait at times,
        // and so does autovacuum on this case's own table: an attempt held only by such is made
        // again, from the deletion on, a second apart, for at most two minutes (as `doneSoon`).
        // Held by one of this case's own connections: fails at once.
        const until = performance.now() + 120_000;
        const after: {
          deletion?: Connection | undefined;
          analyze?: Connection | undefined;
        } = {};
        const own = new Set<unknown>();
        const pidOf = async (c: Connection) =>
          (await c.run("SELECT pg_backend_pid() AS pid")).rows[0]?.["pid"];
        /** A snapshot of this database whose xmin is no older than the next transaction ID now. */
        const later = async (): Promise<Connection> => {
          const c = await Connection.connect(pg.cell, db);
          own.add(await pidOf(c));
          const ref = (
            await pg.sql(db, "SELECT xid(pg_snapshot_xmax(pg_current_snapshot()))::text AS x")
          ).rows[0]?.["x"] as string;
          for (let i = 0; i < 100; i++) {
            await c.run("BEGIN ISOLATION LEVEL REPEATABLE READ");
            const r = await c.run(
              "SELECT age(xid(pg_snapshot_xmin(pg_current_snapshot()))) <= age($1::xid) AS later",
              [ref],
            );
            if (r.rows[0]?.["later"] === true) return c;
            await c.run("ROLLBACK");
            await new Promise((f) => setTimeout(f, 100));
          }
          throw new Error("no snapshot as late as the reference in 10 s");
        };
        // The first wait's steps: its reference is taken at the first, its first look at the second.
        let waited = 0;
        /** Whether the attempt's first snapshot was held until ANALYZE, through the rewrite. */
        let heldThrough = false;
        const b = new PostgresBackend({
          cells: { [CELL]: pg.cell },
          purgeSnapshotWaitMs: 30_000,
          purgeBeforeStep: async (step) => {
            if (step === "wait_snapshots" && ++waited === 2 && after.deletion === undefined) {
              after.deletion = await later();
            }
            if (step === "analyze" && after.deletion !== undefined) {
              heldThrough = true;
              await after.deletion.run("COMMIT");
              await after.deletion.end();
              after.deletion = undefined;
            }
            if (step === "rewrite_statistics" && after.analyze === undefined) {
              after.analyze = await Connection.connect(pg.cell, db);
              own.add(await pidOf(after.analyze));
              await after.analyze.run("BEGIN ISOLATION LEVEL REPEATABLE READ");
              await after.analyze.run("SELECT count(*) FROM pg_class");
            }
          },
        });
        const letGo = async () => {
          for (const c of [after.deletion, after.analyze]) {
            await c?.run("ROLLBACK").catch(() => {});
            await c?.end();
          }
          after.deletion = undefined;
          after.analyze = undefined;
        };
        const s = await b.open(pg.ref(db), { create: true });
        try {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          await s.write((tx) => tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)"));
          for (;;) {
            await s.write((tx) =>
              tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)"),
            );
            await s.write((tx) => tx.exec("DELETE FROM notes"));
            waited = 0;
            heldThrough = false;
            const r = await s.purgeResidue(["notes"]);
            if (r.ok) break;
            // Not done: only ever for holders that are not this case's.
            expect(r.why).toBe("snapshot_timeout");
            const holders = r.why === "snapshot_timeout" ? r.holders : [];
            expect(holders.filter((h) => own.has(h.pid))).toEqual([]);
            if (performance.now() >= until) {
              throw new Error(
                `held by other files' transactions in every attempt for two minutes: ${JSON.stringify(holders)}`,
              );
            }
            await letGo();
            await new Promise((f) => setTimeout(f, 1000));
          }
          expect({ heldThrough, analyze: after.analyze !== undefined }).toEqual({
            heldThrough: true,
            analyze: true,
          });
          expect(await onDisk(db)).toBe(false);
        } finally {
          await letGo();
          await s.close();
        }
      },
      TP * 2,
    );

    it(
      "a view the wait reads that cannot be read: not done (horizon_unreadable), naming it",
      async (ctx) => {
        await withNotes(quick, async (s, db) => {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          // pg_catalog's views are each database's own: this one's only.
          await pg.sql(db, "REVOKE SELECT ON pg_catalog.pg_replication_slots FROM PUBLIC");
          const as = `sst_slots_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
          try {
            // The store's role is a superuser, which no revocation stops: a role that is not.
            await pg.admin(`CREATE ROLE ${as} LOGIN`);
            await pg.admin(`GRANT CONNECT ON DATABASE ${db} TO ${as}`);
            await pg.sql(
              db,
              `GRANT USAGE ON SCHEMA public TO ${as};
               GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${as};
               GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${as}`,
            );
            await pg.sql(db, `ALTER TABLE notes OWNER TO ${as}`);
            await pg.admin(`GRANT pg_maintain, pg_checkpoint TO ${as}`);
            // In the maintenance database, where the clean-up runs it.
            await pg.admin(`GRANT EXECUTE ON FUNCTION pg_switch_wal() TO ${as}`);
            const t = await new PostgresBackend({
              cells: { [CELL]: { ...pg.cell, user: as } },
              purgeSnapshotWaitMs: 300,
            }).open(pg.ref(db), {});
            try {
              expect(await t.purgeResidue(["notes"])).toEqual({
                ok: false,
                why: "horizon_unreadable",
                view: "pg_replication_slots",
                sqlState: "42501",
              });
            } finally {
              await t.close();
            }
          } finally {
            await pg.sql(db, `REASSIGN OWNED BY ${as} TO CURRENT_USER`).catch(() => {});
            await pg.sql(db, `DROP OWNED BY ${as}`).catch(() => {});
            await pg.admin(`REVOKE EXECUTE ON FUNCTION pg_switch_wal() FROM ${as}`).catch(() => {});
            await pg.admin(`DROP ROLE IF EXISTS ${as}`).catch(() => {});
          }
        });
      },
      TP,
    );

    /**
     * Whether the instance runs with what a case needs, a setting only a restart changes. Where it
     * does not, the case is skipped, saying so on stderr; with SAVESLOT_TEST_POSTGRES_REQUIRED=1 it
     * fails instead, so that a run meant to cover these holders cannot pass by skipping them.
     */
    async function instanceRuns(skip: () => void, what: "prepared" | "logical"): Promise<void> {
      const r = await pg.admin(
        `SELECT current_setting('max_prepared_transactions')::int > 0 AS prepared,
           current_setting('wal_level') = 'logical' AS logical`,
      );
      if (r.rows[0]?.[what] === true) return;
      const setting = what === "prepared" ? "max_prepared_transactions > 0" : "wal_level = logical";
      if (process.env["SAVESLOT_TEST_POSTGRES_REQUIRED"] === "1") {
        throw new Error(
          `SAVESLOT_TEST_POSTGRES_REQUIRED=1, but the instance does not run with ${setting}`,
        );
      }
      process.stderr.write(
        `skipped: a residue clean-up case (the instance does not run with ${setting})\n`,
      );
      skip();
    }

    // VACUUM FULL takes a snapshot of its own, whose xmin is the oldest transaction ID running on
    // the whole instance: a transaction with an ID holds every database back, a snapshot alone only
    // its own.
    it(
      "a transaction of another database with an ID, from before the deletion: not done (snapshot_timeout)",
      async (ctx) => {
        await withNotes(quick, async (s, db) => {
          const { su, off } = await expectedMode(db);
          if (!su || !off) ctx.skip();
          const other = await Connection.connect(
            pg.cell,
            pg.cell.maintenanceDatabase ?? "postgres",
          );
          let open = false;
          try {
            // Begun before the deletion: withNotes deleted already, so the rows are written again
            // and deleted after it took its ID.
            await s.write((tx) =>
              tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)"),
            );
            await other.run("BEGIN");
            await other.run("SELECT pg_current_xact_id()");
            open = true;
            const pid = (await other.run("SELECT pg_backend_pid() AS pid")).rows[0]?.["pid"];
            await s.write((tx) => tx.exec("DELETE FROM notes"));
            expect(await s.purgeResidue(["notes"])).toEqual(
              heldBy({
                kind: "session",
                database: pg.cell.maintenanceDatabase ?? "postgres",
                pid,
                since: expect.stringMatching(ISO_UTC),
              }),
            );
            await other.run("COMMIT");
            open = false;
            expect(await doneSoon(s)).toEqual({ ok: true });
            expect(await onDisk(db)).toBe(false);
          } finally {
            if (open) await other.run("ROLLBACK").catch(() => {});
            await other.end();
          }
        });
      },
      TP,
    );

    for (const of of ["this database", "another database"] as const) {
      it(
        `a prepared transaction of ${of} from before the deletion, which no session shows: not done (snapshot_timeout)`,
        async (ctx) => {
          await instanceRuns(() => ctx.skip(), "prepared");
          const db = pg.name();
          const on = of === "this database" ? db : (pg.cell.maintenanceDatabase ?? "postgres");
          const gid = `sst_gid_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
          let prepared = false;
          const s = await quick.open(pg.ref(db), { create: true });
          try {
            const { su, off } = await expectedMode(db);
            if (!su || !off) ctx.skip();
            await s.write(async (tx) => {
              await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
              await tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)");
            });
            // A transaction with an ID, holding no lock on `notes`, prepared: its session then
            // ends, so only pg_prepared_xacts shows it.
            const c = await Connection.connect(pg.cell, on);
            try {
              await c.run("BEGIN");
              await c.run("SELECT pg_current_xact_id()");
              await c.run(`PREPARE TRANSACTION '${gid}'`);
              prepared = true;
            } finally {
              await c.end();
            }
            await s.write((tx) => tx.exec("DELETE FROM notes"));
            expect(await s.purgeResidue(["notes"])).toEqual(
              heldBy({
                kind: "prepared",
                database: on,
                name: gid,
                since: expect.stringMatching(ISO_UTC),
              }),
            );
            await pg.sql(on, `ROLLBACK PREPARED '${gid}'`);
            prepared = false;
            expect(await doneSoon(s)).toEqual({ ok: true });
            expect(await onDisk(db)).toBe(false);
          } finally {
            // Left, it would keep its database from being dropped and hold the whole instance.
            if (prepared) await pg.sql(on, `ROLLBACK PREPARED '${gid}'`).catch(() => {});
            await s.close();
          }
        },
        TP,
      );
    }

    // A logical slot holds the catalogs of every database back to its catalog_xmin, pg_statistic
    // among them, whichever database it is of. Made after the tables' rewrite, it is the second
    // wait (before pg_statistic's rewrite) that it holds. A temporary slot, on a connection of its
    // own: when the connection ends, by the case or by a run killed, the slot goes with it. Making
    // one waits for every transaction then running to end (never while a prepared transaction is
    // held: the cases above let theirs go); a statement_timeout bounds that wait.
    for (const of of ["this database", "another database"] as const) {
      it(
        `a logical replication slot of ${of}, made before pg_statistic's rewrite: not done (snapshot_timeout)`,
        async (ctx) => {
          await instanceRuns(() => ctx.skip(), "logical");
          const db = pg.name();
          const slot = `sst_slot_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
          const on = of === "this database" ? db : (pg.cell.maintenanceDatabase ?? "postgres");
          const holder: { conn?: Connection | undefined } = {};
          let made = false;
          // Other files' write transactions may hold the first wait past its end, before the slot
          // is made, for most of a minute at times: such an attempt is made again, the slot
          // (temporary) gone with its connection, a second apart, for at most two minutes (as
          // `doneSoon`).
          const until = performance.now() + 120_000;
          const b = new PostgresBackend({
            cells: { [CELL]: pg.cell },
            purgeSnapshotWaitMs: 300,
            purgeBeforeStep: async (step) => {
              if (step === "analyze" && !made) {
                made = true;
                holder.conn = await Connection.connect(pg.cell, on);
                await holder.conn.run("SET statement_timeout = '60s'");
                await holder.conn.run(
                  "SELECT 1 FROM pg_create_logical_replication_slot($1, 'pgoutput', true)",
                  [slot],
                );
              }
            },
          });
          const s = await b.open(pg.ref(db), { create: true });
          try {
            const { su, off } = await expectedMode(db);
            if (!su || !off) ctx.skip();
            await s.write(async (tx) => {
              await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
              await tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)");
            });
            await s.write((tx) => tx.exec("DELETE FROM notes"));
            const ours = { kind: "slot", database: on, name: slot };
            for (;;) {
              const r = await s.purgeResidue(["notes"]);
              const named = !r.ok && r.why === "snapshot_timeout" ? r.holders : [];
              if (named.some((h) => h.kind === "slot" && h.name === slot)) {
                expect(r).toEqual(heldBy(ours));
                break;
              }
              // Not held by the slot: only by other files' transactions, at the first wait, before
              // the slot was made. A slot made and not named would be the second wait missing it.
              expect({ outcome: outcomeOf(r), made }).toEqual({
                outcome: "snapshot_timeout",
                made: false,
              });
              if (performance.now() >= until) {
                throw new Error(
                  `held before the slot was made in every attempt for two minutes: ${JSON.stringify(named)}`,
                );
              }
              await holder.conn?.end();
              holder.conn = undefined;
              made = false;
              await new Promise((f) => setTimeout(f, 1000));
            }
            const slots = await pg.admin(
              "SELECT count(*)::int AS n FROM pg_replication_slots WHERE slot_name = $1",
              [slot],
            );
            expect(slots.rows[0]?.["n"]).toBe(1);
            await holder.conn?.end();
            holder.conn = undefined;
            expect(await doneSoon(s)).toEqual({ ok: true });
          } finally {
            await holder.conn?.end();
            await s.close();
          }
        },
        // Up to about two minutes of attempts plus the last (the slot made: up to a minute, its
        // statement_timeout), then up to about two more in doneSoon: past TP, so twice it.
        TP * 2,
      );
    }

    it(
      "a role without the grants: residueMode names them, and a step it may not run is purge_permission",
      async (ctx) => {
        const role = `sst_purge_${process.pid}_${Date.now() % 100000}`;
        try {
          await pg.admin(`CREATE ROLE ${role} LOGIN CREATEDB`);
        } catch {
          ctx.skip();
        }
        const db = pg.name();
        try {
          const as = new PostgresBackend({ cells: { [CELL]: { ...pg.cell, user: role } } });
          // The server's check at start, which what an open says of pg_switch_wal() comes from.
          await as.residueGrants(CELL);
          let opened: PostgresTenantStore | undefined;
          try {
            opened = await as.open(pg.ref(db), { create: true });
          } catch {
            ctx.skip();
          }
          const s = opened as PostgresTenantStore;
          try {
            const mode = s.residueMode;
            expect(mode).not.toBe("in_place");
            const missing = mode === "in_place" ? [] : mode.missing;
            expect(missing).toEqual(expect.arrayContaining(["pg_checkpoint", "pg_switch_wal"]));
            // It made the database, so it owns it: pg_maintain is not needed.
            expect(missing).not.toContain("pg_maintain");
            await s.write((tx) => tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)"));
            const e = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            expect(e instanceof PurgePermissionError ? e.code : e).toBe("purge_permission");
          } finally {
            await s.close();
          }
        } finally {
          await pg.admin(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => {});
          await pg.admin(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
        }
      },
      TP,
    );
  });

  // The clean-up as a role that is neither a superuser nor the owner of the database or its tables,
  // as a deployment's role may be: the tables are made by the test's own role, and the role under
  // test is given what a store needs to read and write them (not MAINTAIN, which `GRANT ALL` would
  // give). A role owning the database may VACUUM its tables and pg_statistic without pg_maintain,
  // so a test run as the owner cannot see a VACUUM that PostgreSQL skips for want of a grant.
  describe("purgeResidue as a role owning nothing", () => {
    const TP = 240_000;
    const OUTCOMES = ["done", "snapshot_timeout"];
    interface Grants {
      readonly maintain: boolean;
      readonly checkpoint: boolean;
      /** Granted `pg_switch_wal()` in the cell's maintenance database, where the clean-up runs it. */
      readonly switchWal: boolean;
      /** Granted `pg_switch_wal()` in the store's own database too. */
      readonly switchWalInStore?: boolean;
      /** The maintenance database the role's cell names, in place of the test cell's. */
      readonly maintenanceDatabase?: string;
      /** No check at start before the store is opened (the server's, `residueGrants`). */
      readonly notChecked?: boolean;
      /** The role does not inherit its roles' privileges (they are not in effect without SET ROLE). */
      readonly noinherit?: boolean;
      /** The role owns the store's database (not its tables). */
      readonly ownsDatabase?: boolean;
      /** The role owns the table `notes` (not the database, nor the store's other tables). */
      readonly ownsNotes?: boolean;
      /** The role owns every table of the store's database. */
      readonly ownsTables?: boolean;
      /** The role's default `client_min_messages`. */
      readonly minMessages?: string;
    }
    /** A store made by the test's role, opened as a new role with `g`. Skipped where roles cannot be made. */
    async function asRole(
      skip: () => void,
      g: Grants,
      f: (s: PostgresTenantStore, db: string, as: PostgresCell) => Promise<void>,
      /** The store's backend's other options, given the role's name. */
      more: (role: string) => Omit<PostgresBackendOptions, "cells"> = () => ({}),
    ): Promise<void> {
      const role = `sst_purge_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
      const db = pg.name();
      try {
        await pg.admin(`CREATE ROLE ${role} LOGIN${g.noinherit === true ? " NOINHERIT" : ""}`);
      } catch {
        skip();
        return;
      }
      try {
        const made = await backend.open(pg.ref(db), { create: true });
        try {
          await made.write(async (tx) => {
            await tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)");
            await tx.exec("INSERT INTO notes (body) SELECT 'gone' FROM generate_series(1, 300)");
          });
          await made.write((tx) => tx.exec("DELETE FROM notes"));
        } finally {
          await made.close();
        }
        await pg.admin(`GRANT CONNECT ON DATABASE ${db} TO ${role}`);
        await pg.sql(
          db,
          `GRANT USAGE ON SCHEMA public TO ${role};
           GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role};
           GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${role}`,
        );
        if (g.ownsDatabase === true) await pg.admin(`ALTER DATABASE ${db} OWNER TO ${role}`);
        if (g.ownsNotes === true) await pg.sql(db, `ALTER TABLE notes OWNER TO ${role}`);
        if (g.ownsTables === true)
          await pg.sql(
            db,
            `DO $$ DECLARE t regclass; BEGIN
               FOR t IN SELECT oid FROM pg_class
                 WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
               LOOP EXECUTE format('ALTER TABLE %s OWNER TO ${role}', t); END LOOP; END $$`,
          );
        if (g.minMessages !== undefined)
          await pg.admin(`ALTER ROLE ${role} SET client_min_messages = ${g.minMessages}`);
        if (g.maintain) await pg.admin(`GRANT pg_maintain TO ${role}`);
        if (g.checkpoint) await pg.admin(`GRANT pg_checkpoint TO ${role}`);
        // A function's grant is kept in the database it is made in: the cell's maintenance
        // database, where the clean-up runs it; `switchWalInStore`, the store's, where it does not.
        if (g.switchWal) await pg.admin(`GRANT EXECUTE ON FUNCTION pg_switch_wal() TO ${role}`);
        if (g.switchWalInStore === true)
          await pg.sql(db, `GRANT EXECUTE ON FUNCTION pg_switch_wal() TO ${role}`);
        const as = {
          ...pg.cell,
          user: role,
          ...(g.maintenanceDatabase !== undefined
            ? { maintenanceDatabase: g.maintenanceDatabase }
            : {}),
        };
        const roles = new PostgresBackend({ cells: { [CELL]: as }, ...more(role) });
        // The server's check at start, which what an open says of pg_switch_wal() comes from; a
        // maintenance database not reached leaves it not known.
        if (g.notChecked !== true) await roles.residueGrants(CELL).catch(() => undefined);
        const s = await roles.open(pg.ref(db), {});
        try {
          await f(s, db, as);
        } finally {
          await s.close();
        }
      } finally {
        await pg.admin(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => {});
        await pg.admin(`REVOKE EXECUTE ON FUNCTION pg_switch_wal() FROM ${role}`).catch(() => {});
        await pg.admin(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
      }
    }
    /** `wal_recycle` of the instance, which no grant changes. */
    const walMissing = async (db: string) =>
      (await pg.sql(db, "SELECT current_setting('wal_recycle') = 'off' AS off")).rows[0]?.[
        "off"
      ] === true
        ? []
        : ["wal_recycle"];
    const modeOf = (missing: readonly string[]) =>
      missing.length === 0 ? "in_place" : { inPlace: false, missing };
    const missingOf = (e: unknown) =>
      e instanceof PurgePermissionError ? [e.code, e.step, e.missing] : [String(e)];
    const fileOf = async (db: string) =>
      (await pg.sql(db, "SELECT pg_relation_filenode('public.notes')::text AS f")).rows[0]?.["f"];
    /**
     * The instance's steps cannot be done: those on the tenant's own database are, table `notes` in
     * a new file, and the clean-up is refused after them, naming `missing`.
     */
    async function logLeft(
      s: PostgresTenantStore,
      db: string,
      missing: readonly string[],
      lacking?: readonly ResidueGrant[],
    ) {
      const was = await fileOf(db);
      let onDatabase = 0;
      let e: unknown;
      for (let i = 0; i < 10 && !(e instanceof Error); i++) {
        if (i > 0) {
          expect(OUTCOMES).toContain(outcomeOf(e as never));
          expect(onDatabase).toBe(0);
          await new Promise((f) => setTimeout(f, 1000));
        }
        e = await s
          .purgeResidue(["notes"], {
            ...(lacking !== undefined ? { lacking } : {}),
            onDatabaseDone: async () => {
              onDatabase++;
            },
          })
          .catch((x: unknown) => x);
      }
      expect(missingOf(e)).toEqual(["purge_permission", "grants", missing]);
      expect(onDatabase).toBe(1);
      expect(await fileOf(db)).not.toBe(was);
    }
    /**
     * Not in place: the clean-up refused at its start (`grants`), naming `missing`, and table
     * `notes` not rewritten (its file node as before), however often it is asked.
     */
    async function refusedAtStart(s: PostgresTenantStore, db: string, missing: readonly string[]) {
      const node = async () =>
        (await pg.sql(db, "SELECT pg_relation_filenode('public.notes')::text AS f")).rows[0]?.["f"];
      const was = await node();
      for (let i = 0; i < 2; i++) {
        const e = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
        expect(
          e instanceof PurgePermissionError ? [e.code, e.step, e.missing] : [String(e)],
        ).toEqual(["purge_permission", "grants", missing]);
      }
      expect(await node()).toBe(was);
    }

    it(
      "all three grants: residueMode in place, and the clean-up done, no step skipped",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true },
          async (s, db, as) => {
            const wal = await walMissing(db);
            expect(s.residueMode).toEqual(modeOf(wal));
            if (wal.length > 0) {
              // wal_recycle on at open: the steps on the database only.
              await logLeft(s, db, wal);
              return;
            }
            // Done: other sessions may keep it from being so for a moment (not done is no
            // failure, it is tried again); a few tries apart, it is done.
            let r = await s.purgeResidue(["notes"]);
            for (let i = 0; i < 10 && !r.ok; i++) {
              expect(OUTCOMES).toContain(outcomeOf(r));
              await new Promise((f) => setTimeout(f, 1000));
              r = await s.purgeResidue(["notes"]);
            }
            // Done: a step skipped would have thrown (its file unchanged, or MAINTAIN missing).
            expect(r).toEqual({ ok: true });
          },
        );
      },
      TP,
    );

    const WITHOUT: readonly (readonly [string, Grants])[] = [
      ["pg_maintain", { maintain: false, checkpoint: true, switchWal: true }],
      ["pg_checkpoint", { maintain: true, checkpoint: false, switchWal: true }],
      ["pg_switch_wal", { maintain: true, checkpoint: true, switchWal: false }],
    ];
    for (const [missing, grants] of WITHOUT) {
      it(
        missing === "pg_maintain"
          ? "without MAINTAIN on the tables: residueMode names pg_maintain, and the clean-up is refused before any step, the table not rewritten"
          : `without ${missing}: residueMode names it, the steps on the tenant's own database done, the log left`,
        async (ctx) => {
          await asRole(
            () => ctx.skip(),
            grants,
            async (s, db) => {
              const wal = await walMissing(db);
              expect(s.residueMode).toEqual(modeOf([missing, ...wal]));
              if (missing === "pg_maintain") await refusedAtStart(s, db, [missing, ...wal]);
              else await logLeft(s, db, [missing, ...wal]);
            },
          );
        },
        TP,
      );
    }

    it(
      "pg_switch_wal granted in the store's database only, not the maintenance database: missing, the log left",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: false, switchWalInStore: true },
          async (s, db) => {
            const wal = await walMissing(db);
            expect(s.residueMode).toEqual(modeOf(["pg_switch_wal", ...wal]));
            await logLeft(s, db, ["pg_switch_wal", ...wal]);
          },
        );
      },
      TP,
    );

    it(
      "the switch in its place, on the maintenance database: checkpoint, switch_wal, checkpoint, checkpoint, then wal_recycle read again",
      async (ctx) => {
        const ran: string[] = [];
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true },
          async (s, db) => {
            if ((await walMissing(db)).length > 0) return;
            let r = await s.purgeResidue(["notes"]);
            for (let i = 0; i < 10 && !r.ok; i++) {
              expect(OUTCOMES).toContain(outcomeOf(r));
              await new Promise((f) => setTimeout(f, 1000));
              ran.length = 0;
              r = await s.purgeResidue(["notes"]);
            }
            expect(r).toEqual({ ok: true });
            expect(ran.slice(ran.lastIndexOf("rewrite_statistics") + 1)).toEqual([
              "checkpoint",
              "switch_wal",
              "checkpoint",
              "checkpoint",
              "wal_recycle",
            ]);
          },
          () => ({
            purgeBeforeStep: async (step) => {
              ran.push(step);
            },
          }),
        );
      },
      TP,
    );

    it(
      "pg_switch_wal not granted and not known at the open (no check at start): in place, the tables rewritten, refused at switch_wal",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: false, notChecked: true },
          async (s, db) => {
            const wal = await walMissing(db);
            expect(s.residueMode).toEqual(modeOf(wal));
            if (wal.length > 0) return;
            const node = () => fileOf(db);
            const was = await node();
            let e: unknown = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            for (let i = 0; i < 10 && !(e instanceof PurgePermissionError); i++) {
              expect(e).not.toEqual({ ok: true });
              expect(OUTCOMES).toContain(outcomeOf(e as never));
              await new Promise((f) => setTimeout(f, 1000));
              e = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            }
            expect(missingOf(e)).toEqual(["purge_permission", "switch_wal", ["pg_switch_wal"]]);
            // Refused after the rewrites: the table's file is a new one, and the switch not made.
            expect(await node()).not.toBe(was);
          },
        );
      },
      TP,
    );

    it(
      "pg_switch_wal not known at the open: asked before the clean-up; not granted is not kept, granted is",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: false, notChecked: true },
          async (s, db, as) => {
            if ((await walMissing(db)).length > 0) {
              // It would not change which steps are done: not asked.
              expect(await s.residueLacks()).toEqual(["wal_recycle"]);
              return;
            }
            expect(await s.residueLacks()).toEqual(["pg_switch_wal"]);
            await logLeft(s, db, ["pg_switch_wal"], ["pg_switch_wal"]);
            await pg.admin(`GRANT EXECUTE ON FUNCTION pg_switch_wal() TO ${as.user}`);
            expect(await s.residueLacks()).toEqual([]);
            await pg.admin(`REVOKE EXECUTE ON FUNCTION pg_switch_wal() FROM ${as.user}`);
            expect(await s.residueLacks()).toEqual([]);
          },
        );
      },
      TP,
    );

    it(
      "the maintenance database not reached: pg_switch_wal not counted missing, and the clean-up fails at the switch, never done",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          {
            maintain: true,
            checkpoint: true,
            switchWal: true,
            // A maintenance database that is not there: neither asked nor switched on.
            maintenanceDatabase: "sst_no_such_database",
          },
          async (s, db) => {
            const wal = await walMissing(db);
            expect(s.residueMode).toEqual(modeOf(wal));
            if (wal.length > 0) return;
            let e: unknown = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            for (let i = 0; i < 10 && !(e instanceof Error); i++) {
              expect(e).not.toEqual({ ok: true });
              await new Promise((f) => setTimeout(f, 1000));
              e = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            }
            expect(e).not.toBeInstanceOf(PurgePermissionError);
            expect((e as { code?: unknown }).code).toBe("connection_failed");
          },
        );
      },
      TP,
    );

    it(
      "residueGrants: the cell's instance checked on its maintenance database, the items missing",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: false, checkpoint: true, switchWal: false, switchWalInStore: true },
          async (_s, db, as) => {
            const wal = await walMissing(db);
            const b = new PostgresBackend({ cells: { [CELL]: as } });
            // pg_maintain is not named: who owns the tenants' databases cannot be told here.
            expect(await b.residueGrants(CELL)).toEqual(["pg_switch_wal", ...wal]);
            await pg.admin(`GRANT EXECUTE ON FUNCTION pg_switch_wal() TO ${as.user}`);
            expect(
              await new PostgresBackend({ cells: { [CELL]: as } }).residueGrants(CELL),
            ).toEqual(wal);
          },
        );
      },
      TP,
    );

    it(
      "a NOINHERIT role granted pg_maintain and pg_checkpoint: not in effect, residueMode names both, refused before any step",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true, noinherit: true },
          async (s, db) => {
            const wal = await walMissing(db);
            expect(s.residueMode).toEqual(modeOf(["pg_maintain", "pg_checkpoint", ...wal]));
            await refusedAtStart(s, db, ["pg_maintain", "pg_checkpoint", ...wal]);
          },
        );
      },
      TP,
    );

    it(
      "the database's owner without pg_maintain, its warnings set not to reach the client: refused before any step, the table not rewritten",
      async (ctx) => {
        // Another role owns the tables: the owner of the database alone has no MAINTAIN on them.
        await asRole(
          () => ctx.skip(),
          {
            maintain: false,
            checkpoint: true,
            switchWal: true,
            ownsDatabase: true,
            minMessages: "error",
          },
          async (s, db) => {
            await refusedAtStart(s, db, ["pg_maintain", ...(await walMissing(db))]);
          },
        );
      },
      TP,
    );

    /** The files of the database's relations that hold `marker`, by relation. */
    const holding = async (db: string, marker: string) => {
      await pg.sql(db, "CHECKPOINT");
      return (
        await pg.sql(
          db,
          `SELECT relname AS n FROM pg_class
           WHERE relkind IN ('r', 'i', 't') AND NOT relisshared AND pg_relation_size(oid) > 0
             AND position(convert_to($1, 'UTF8')
               in pg_read_binary_file(pg_relation_filepath(oid))) > 0
           ORDER BY relname`,
          [marker],
        )
      ).rows.map((x) => x["n"]);
    };
    for (const [name, grants, missing] of [
      ["with the instance's grants, but not pg_maintain: wholly done", true, []],
      ["with no grant: the log left", false, ["pg_checkpoint", "pg_switch_wal"]],
    ] as const) {
      it(
        `the owner of the database and its tables, ${name}; the deleted text in none of the database's files`,
        async (ctx) => {
          await asRole(
            () => ctx.skip(),
            {
              maintain: false,
              checkpoint: grants,
              switchWal: grants,
              ownsDatabase: true,
              ownsTables: true,
            },
            async (s, db) => {
              const wal = await walMissing(db);
              expect(s.residueMode).toEqual(modeOf([...missing, ...wal]));
              const marker = `XOWNER_${process.pid}_${Math.floor(Math.random() * 1e6)}`;
              await s.write(async (tx) => {
                // Autovacuum could take the deleted rows from a file before the case looks there.
                await tx.exec(
                  "ALTER TABLE notes SET (autovacuum_enabled = false, toast.autovacuum_enabled = false)",
                );
                await tx.exec("CREATE INDEX notes_body ON notes (body)");
                await tx.exec(
                  `INSERT INTO notes (body) SELECT '${marker}' FROM generate_series(1, 300)`,
                );
                await tx.exec("ANALYZE notes");
              });
              await s.write((tx) => tx.exec("DELETE FROM notes"));
              expect(await holding(db, marker)).toEqual(
                expect.arrayContaining(["notes", "notes_body", "pg_statistic"]),
              );
              if (grants && wal.length === 0) expect(await doneSoon(s)).toEqual({ ok: true });
              else await logLeft(s, db, [...missing, ...wal]);
              expect(await holding(db, marker)).toEqual([]);
            },
          );
        },
        TP,
      );
    }

    it(
      "no room on the disk for a rewrite: disk_full with its step, not a failure",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true, ownsNotes: true },
          async (s, db) => {
            // An index PostgreSQL builds again with the table, whose function then says so.
            await pg.sql(
              db,
              `SET test.room = 'yes';
               CREATE FUNCTION public.room(t text) RETURNS text IMMUTABLE LANGUAGE plpgsql AS $$
               BEGIN
                 IF current_setting('test.room', true) IS DISTINCT FROM 'yes' THEN
                   RAISE EXCEPTION 'no space left' USING ERRCODE = '53100';
                 END IF;
                 RETURN t;
               END $$;
               INSERT INTO notes (body) VALUES ('kept');
               CREATE INDEX notes_room ON notes (public.room(body))`,
            );
            let r = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            for (let i = 0; i < 10 && outcomeOf(r as never) === "snapshot_timeout"; i++) {
              await new Promise((f) => setTimeout(f, 1000));
              r = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
            }
            expect(r).toEqual({ ok: false, why: "disk_full", step: "rewrite" });
            const next = await s.purgeResidue(["notes"]);
            expect(next).toMatchObject({ ok: false, why: "server_paused" });
          },
        );
      },
      TP,
    );

    it(
      "the connection gone during a rewrite: its own reason, and no other database of the server rewritten for a day",
      async (ctx) => {
        let roles: PostgresBackend | undefined;
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true, ownsNotes: true },
          async (s, db, as) => {
            await pg.sql(
              db,
              `SET test.room = 'yes';
               CREATE FUNCTION public.room(t text) RETURNS text IMMUTABLE LANGUAGE plpgsql AS $$
               BEGIN
                 IF current_setting('test.room', true) IS DISTINCT FROM 'yes' THEN
                   PERFORM pg_terminate_backend(pg_backend_pid());
                   PERFORM pg_sleep(1);
                 END IF;
                 RETURN t;
               END $$;
               INSERT INTO notes (body) VALUES ('kept');
               CREATE INDEX notes_room ON notes (public.room(body))`,
            );
            roles = new PostgresBackend({ cells: { [CELL]: as, other: as } });
            const [a, b, c] = await Promise.all([
              roles.open(pg.ref(db), {}),
              roles.open(pg.ref(db), {}),
              roles.open({ ...pg.ref(db), cell: "other" } as never, {}),
            ]);
            try {
              let r = await a.purgeResidue(["notes"]).catch((x: unknown) => x);
              for (let i = 0; i < 10 && outcomeOf(r as never) === "snapshot_timeout"; i++)
                r = await a.purgeResidue(["notes"]).catch((x: unknown) => x);
              expect(r).toEqual({
                ok: false,
                why: "rewrite_cut_off",
                step: "rewrite",
                sqlState: "57P01",
              });
              const file = await fileOf(db);
              const paused = await b.purgeResidue([]);
              expect(paused).toMatchObject({ ok: false, why: "server_paused" });
              expect((paused as { waitMs: number }).waitMs).toBeGreaterThan(23 * 3_600_000);
              expect(await fileOf(db)).toBe(file);
              // Another server's databases go on.
              expect(
                outcomeOf((await c.purgeResidue([]).catch((x: unknown) => x)) as never),
              ).not.toBe("server_paused");
            } finally {
              for (const x of [a, b, c]) await x.close().catch(() => {});
            }
            expect(s.usable).toBe(true);
          },
        );
      },
      TP,
    );

    for (const [what, revoke] of [
      ["by the log's position", []],
      ["by the count of checkpoints", ["pg_control_checkpoint()"]],
    ] as const) {
      it(
        `without the instance's grants, at most so much rewritten before a checkpoint passes, ${what}`,
        async (ctx) => {
          await asRole(
            () => ctx.skip(),
            { maintain: true, checkpoint: false, switchWal: false, ownsNotes: true },
            async (_s, db, as) => {
              for (const f of revoke)
                await pg.sql(db, `REVOKE EXECUTE ON FUNCTION ${f} FROM PUBLIC`);
              const bytes = Number(
                (
                  await pg.sql(
                    db,
                    `SELECT pg_total_relation_size('public.notes') + pg_total_relation_size('pg_statistic') AS b`,
                  )
                ).rows[0]?.["b"],
              );
              const tried = async (rewriteLimitBytes: number, times: number) => {
                const roles = new PostgresBackend({ cells: { [CELL]: as }, rewriteLimitBytes });
                const s = await roles.open(pg.ref(db), {});
                const out: unknown[] = [];
                try {
                  for (let i = 0; i < times; ) {
                    const r = await s
                      .purgeResidue(["notes"], { lacking: ["pg_checkpoint"] })
                      .catch((x: unknown) => x);
                    if (outcomeOf(r as never) === "snapshot_timeout") continue;
                    out.push(r instanceof PurgePermissionError ? "rewritten" : r);
                    i++;
                    if (i === 2) {
                      await pg.admin("CHECKPOINT");
                      await pg.sql(db, "CREATE TABLE more (); DROP TABLE more");
                      await pg.admin("CHECKPOINT");
                    }
                  }
                } finally {
                  await s.close();
                }
                return out;
              };
              const was = await fileOf(db);
              expect(await tried(0, 1)).toEqual([
                expect.objectContaining({ why: "rewrite_too_large", limitBytes: 0 }),
              ]);
              expect(await fileOf(db)).toBe(was);
              // Room for one, not for two; again once checkpoints passed.
              const limit = Math.floor(bytes * 1.5);
              expect(await tried(limit, 3)).toEqual([
                "rewritten",
                expect.objectContaining({ why: "checkpoint_awaited", limitBytes: limit }),
                "rewritten",
              ]);
            },
          );
        },
        TP,
      );
    }

    it(
      "the owner of the table, not of the database, without pg_maintain: refused before any step, the table not rewritten",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: false, checkpoint: true, switchWal: true, ownsNotes: true },
          async (s, db) => {
            await refusedAtStart(s, db, ["pg_maintain", ...(await walMissing(db))]);
          },
        );
      },
      TP,
    );

    it(
      "without pg_maintain, a VACUUM FULL PostgreSQL skips leaves the file as it was, and MAINTAIN reads false",
      async (ctx) => {
        // What the clean-up tells a skipped step by, read as the role without the server's words:
        // PostgreSQL skips a VACUUM the role may not run with only a warning.
        await asRole(
          () => ctx.skip(),
          { maintain: false, checkpoint: true, switchWal: true },
          async (_s, db, as) => {
            const c = await Connection.connect(as, db);
            try {
              for (const relation of ['public."notes"', "pg_catalog.pg_statistic"]) {
                const node = async () =>
                  (await c.run("SELECT pg_relation_filenode($1::regclass)::text AS f", [relation]))
                    .rows[0]?.["f"];
                const was = await node();
                await c.run(`VACUUM FULL ${relation}`);
                const may = await c.run(
                  "SELECT has_table_privilege(current_user, $1::regclass, 'MAINTAIN') AS may",
                  [relation],
                );
                expect({
                  relation,
                  same: (await node()) === was,
                  may: may.rows[0]?.["may"],
                }).toEqual({ relation, same: true, may: false });
              }
            } finally {
              await c.end();
            }
          },
        );
      },
      TP,
    );

    it(
      "a role without pg_read_all_stats sees another role's snapshot from before the deletion: not done",
      async (ctx) => {
        await asRole(
          () => ctx.skip(),
          { maintain: true, checkpoint: true, switchWal: true },
          async (s, db, as) => {
            if ((await walMissing(db)).length > 0) ctx.skip();
            const r = await pg.admin(
              `SELECT pg_has_role($1, 'pg_read_all_stats', 'member') AS stats,
                 (SELECT rolsuper FROM pg_roles WHERE rolname = $1) AS su`,
              [as.user],
            );
            expect(r.rows[0]).toEqual({ stats: false, su: false });
            // The test's own role holds a snapshot that began before the deletion: the role under
            // test is neither a superuser nor pg_read_all_stats, and sees its backend_xmin.
            const other = await Connection.connect(pg.cell, db);
            try {
              await other.run("BEGIN ISOLATION LEVEL REPEATABLE READ");
              await other.run("SELECT count(*) FROM pg_class");
              const pid = (await other.run("SELECT pg_backend_pid() AS pid")).rows[0]?.["pid"];
              // Named all the same, by its database and process; when it began is not shown to
              // this role (pg_stat_activity hides xact_start of another role's session).
              const r = await s.purgeResidue(["notes"]);
              expect(r).toEqual(heldBy({ kind: "session", database: db, pid }));
              const named = !r.ok && r.why === "snapshot_timeout" ? r.holders : [];
              expect(named.find((h) => h.pid === pid)?.since).toBeUndefined();
            } finally {
              await other.run("ROLLBACK").catch(() => {});
              await other.end();
            }
          },
          () => ({ purgeSnapshotWaitMs: 300 }),
        );
      },
      TP,
    );

    // Each refusal during a run names the grant its step needs (04-contract-types §4.8: the
    // residue is listed with `missing`), whichever way PostgreSQL refuses it: a VACUUM FULL that
    // leaves the file as it was, no MAINTAIN before ANALYZE, a statement refused with 42501.
    for (const [step, grant, owns, how] of [
      ["rewrite", "pg_maintain", false, "the step is skipped"],
      ["rewrite_statistics", "pg_maintain", true, "the step is skipped"],
      ["analyze", "pg_maintain", false, "no MAINTAIN"],
      ["checkpoint", "pg_checkpoint", false, "the statement refused"],
      ["switch_wal", "pg_switch_wal", false, "the statement refused"],
    ] as const) {
      it(
        `${grant} revoked during the clean-up, before ${step}: ${how}, purge_permission naming ${grant}`,
        async (ctx) => {
          let revoked = false;
          await asRole(
            () => ctx.skip(),
            // Owning `notes`, the role rewrites and analyzes it without pg_maintain: only
            // pg_statistic's rewrite is left to be skipped.
            { maintain: true, checkpoint: true, switchWal: true, ownsNotes: owns },
            async (s, db) => {
              if ((await walMissing(db)).length > 0) ctx.skip();
              const e = await s.purgeResidue(["notes"]).catch((x: unknown) => x);
              expect({ revoked, outcome: missingOf(e) }).toEqual({
                revoked: true,
                outcome: ["purge_permission", step, [grant]],
              });
            },
            (role) => ({
              purgeBeforeStep: async (at) => {
                if (at === step && !revoked) {
                  revoked = true;
                  if (grant === "pg_switch_wal")
                    await pg.admin(`REVOKE EXECUTE ON FUNCTION pg_switch_wal() FROM ${role}`);
                  else await pg.admin(`REVOKE ${grant} FROM ${role}`);
                }
              },
            }),
          );
        },
        TP,
      );
    }

    it(
      "wal_recycle turned on by a reload after the store opened: the clean-up reads it, the log left",
      async (ctx) => {
        // The instance's setting, through ALTER SYSTEM and a reload; where it is given on the
        // server's command line (which ALTER SYSTEM does not override), skipped.
        const read = async () =>
          (await pg.admin("SELECT current_setting('wal_recycle') AS v")).rows[0]?.["v"];
        if ((await read()) !== "off") ctx.skip();
        // Whether the instance's `off` comes from ALTER SYSTEM: then it is set back, not reset.
        const byAlterSystem =
          (
            await pg.admin(
              `SELECT count(*)::int AS n FROM pg_file_settings
               WHERE name = 'wal_recycle' AND sourcefile LIKE '%postgresql.auto.conf'`,
            )
          ).rows[0]?.["n"] !== 0;
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        try {
          await s.write((tx) => tx.exec("CREATE TABLE notes (id serial PRIMARY KEY, body text)"));
          try {
            await pg.admin("ALTER SYSTEM SET wal_recycle = on");
            await pg.admin("SELECT pg_reload_conf()");
          } catch {
            ctx.skip();
          }
          let on = false;
          for (let i = 0; i < 50 && !on; i++) {
            on = (await read()) === "on";
            if (!on) await new Promise((f) => setTimeout(f, 100));
          }
          if (!on) ctx.skip();
          expect(s.residueMode).toBe("in_place");
          await logLeft(s, db, ["wal_recycle"]);
        } finally {
          await pg
            .admin(
              byAlterSystem
                ? "ALTER SYSTEM SET wal_recycle = off"
                : "ALTER SYSTEM RESET wal_recycle",
            )
            .catch(() => {});
          await pg.admin("SELECT pg_reload_conf()").catch(() => {});
          // Back as it was before the next test: a reload takes effect a moment later.
          for (let i = 0; i < 50 && (await read()) !== "off"; i++)
            await new Promise((f) => setTimeout(f, 100));
          await s.close();
        }
      },
      TP,
    );
  });

  describe("a write that waited for the lock, on a database whose default isolation is repeatable read", () => {
    /**
     * A store over a tenant with a table `t`, opened after the database's default isolation was
     * set to repeatable read. `during` runs on another connection that holds the tenant's lock
     * while the store's write `fn` waits for it, and commits before the write goes on.
     */
    async function waited<T>(
      fn: (tx: {
        query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
      }) => Promise<T>,
      during: (other: Connection) => Promise<unknown>,
    ): Promise<{ result: Promise<T>; s: PostgresTenantStore; db: string }> {
      const db = pg.name();
      await withStore(db, (s) => s.write((tx) => tx.exec("CREATE TABLE t (x INT)")));
      await pg.admin(
        `ALTER DATABASE "${db}" SET default_transaction_isolation = 'repeatable read'`,
      );
      const s = await backend.open(pg.ref(db), {});
      const other = await Connection.connect(pg.cell, db);
      try {
        await other.run("BEGIN ISOLATION LEVEL READ COMMITTED");
        await other.run(`SELECT pg_advisory_xact_lock(${WRITE_LOCK[0]}, ${WRITE_LOCK[1]})`);
        const result = s.write((tx) => fn(tx as never));
        result.catch(() => {});
        const waiting = async () => {
          for (let i = 0; i < 600; i++) {
            const r = await pg.admin(
              `SELECT count(*)::int4 AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
               WHERE l.locktype = 'advisory' AND NOT l.granted AND a.datname = $1`,
              [db],
            );
            if (r.rows[0]?.["n"] === 1) return;
            await new Promise((r) => setTimeout(r, 10));
          }
          throw new Error("the write never waited for the lock");
        };
        // A write that fails or ends before it waits ends this with what it did.
        await Promise.race([
          waiting(),
          result.then(() => {
            throw new Error("the write ended without waiting for the lock");
          }),
        ]);
        await during(other);
        await other.run("COMMIT");
        await result.catch(() => {});
        return { result, s, db };
      } catch (e) {
        await s.close().catch(() => {});
        throw e;
      } finally {
        await other.end();
      }
    }

    it(
      "its reads see a row another connection committed while it waited",
      async () => {
        const { result, s } = await waited(
          async (tx) => (await tx.query("SELECT count(*)::int4 AS n FROM t")).rows[0]?.["n"],
          (other) => other.run("INSERT INTO t VALUES (1)"),
        );
        try {
          expect(await result).toBe(1);
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "the epoch row changed while it waited (as the local mode's opening would) changes nothing: it writes",
      async () => {
        const { result, s, db } = await waited(
          async () => "written",
          (other) =>
            other.run("UPDATE meta SET value = (value::bigint + 1)::text WHERE key = $1", [
              META_KEYS.ownershipEpoch,
            ]),
        );
        try {
          expect(await result).toBe("written");
          expect(await epochIn(db)).toBe(1);
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "a newer format written while it waited (another version upgraded it): format_too_new, nothing written",
      async () => {
        const { result, s } = await waited(
          async () => "written",
          (other) =>
            other.run("UPDATE meta SET value = $1 WHERE key = $2", [
              String(STORAGE_FORMAT_VERSION + 1),
              META_KEYS.storageFormat,
            ]),
        );
        try {
          expect(await codeOf(result)).toBe("format_too_new");
        } finally {
          await s.close();
        }
      },
      T,
    );
  });

  // Two openers of one database (02-architecture §7): neither takes the tenant from the other.
  // The writes are serialized by the tenant's lock; each read and write checks the storage format,
  // and each write the seal.
  describe("two openers of one database", () => {
    it(
      "both write, by turns, and each reads the other's; neither is refused, both keep their connection",
      async () => {
        const db = pg.name();
        const first = await backend.open(pg.ref(db), { create: true });
        await first.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
        const second = await backend.open(pg.ref(db), {});
        try {
          await first.write((tx) => tx.query("INSERT INTO t VALUES (1)"));
          await second.write((tx) => tx.query("INSERT INTO t VALUES (2)"));
          await first.write((tx) => tx.query("INSERT INTO t VALUES (3)"));
          expect([await count(first, "t"), await count(second, "t")]).toEqual([3, 3]);
          const conns = await pg.admin(
            "SELECT count(*)::int4 AS n FROM pg_stat_activity WHERE datname = $1",
            [db],
          );
          expect(conns.rows[0]?.["n"]).toBe(2);
          expect(await epochIn(db)).toBe(0);
        } finally {
          await first.close();
          await second.close();
        }
      },
      T,
    );

    it(
      "a second opener waits for the write in progress; then both go on writing",
      async () => {
        const db = pg.name();
        const first = await backend.open(pg.ref(db), { create: true });
        await first.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
        let release: () => void = () => {};
        const held = new Promise<void>((r) => {
          release = r;
        });
        let inside: () => void = () => {};
        const started = new Promise<void>((r) => {
          inside = r;
        });
        const writing = first.write(async (tx) => {
          await tx.query("INSERT INTO t VALUES (1)");
          inside();
          await held;
        });
        await started;
        let opened = false;
        const opening = backend.open(pg.ref(db), {}).then((s) => {
          opened = true;
          return s;
        });
        // The opener is waiting on the lock: seen in the server, not by a pause.
        await expect
          .poll(
            async () =>
              (
                await pg.admin(
                  `SELECT count(*)::int4 AS n FROM pg_locks l JOIN pg_database d ON d.oid = l.database
                   WHERE d.datname = $1 AND l.locktype = 'advisory' AND NOT l.granted`,
                  [db],
                )
              ).rows[0]?.["n"],
            { timeout: 20_000 },
          )
          .toBe(1);
        expect(opened).toBe(false);
        release();
        await writing;
        const second = await opening;
        try {
          expect(await count(second, "t")).toBe(1);
          await first.write((tx) => tx.query("INSERT INTO t VALUES (2)"));
          await second.write((tx) => tx.query("INSERT INTO t VALUES (3)"));
          expect(await count(first, "t")).toBe(3);
        } finally {
          await first.close();
          await second.close();
        }
      },
      T,
    );

    it(
      "the storage of a newer format: each read, write and read's record refused with format_too_new; the store stays to be closed",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        try {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
          // What a newer version's upgrade leaves: the format raised under the lock.
          await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
            String(STORAGE_FORMAT_VERSION + 1),
            META_KEYS.storageFormat,
          ]);
          expect(await codeOf(s.write((tx) => tx.query("INSERT INTO t VALUES (1)")))).toBe(
            "format_too_new",
          );
          expect(await codeOf(s.read((tx) => tx.query("SELECT 1")))).toBe("format_too_new");
          // A read's record too: written by this version's code into the newer format otherwise.
          expect(await codeOf(s.recordReads((tx) => tx.query("INSERT INTO t VALUES (2)")))).toBe(
            "format_too_new",
          );
          // Nothing written.
          await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
            String(STORAGE_FORMAT_VERSION),
            META_KEYS.storageFormat,
          ]);
          expect(await count(s, "t")).toBe(0);
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "a sealed tenant: a write refused with tenant_sealed, nothing written; a read and its record as before",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
          await pg.sql(db, "INSERT INTO meta (key, value) VALUES ($1, $2)", [
            META_KEYS.sealed,
            "im_example",
          ]);
          expect(await codeOf(s.write((tx) => tx.query("INSERT INTO t VALUES (1)")))).toBe(
            "tenant_sealed",
          );
          expect(await count(s, "t")).toBe(0);
          // A read's record is part of the read: the seal does not refuse it.
          await s.recordReads((tx) => tx.query("INSERT INTO t VALUES (2)"));
          expect(await count(s, "t")).toBe(1);
          await pg.sql(db, "DELETE FROM meta WHERE key = $1", [META_KEYS.sealed]);
          await s.write((tx) => tx.query("INSERT INTO t VALUES (1)"));
          expect(await count(s, "t")).toBe(2);
        });
      },
      T,
    );
  });

  describe("a connection that goes away", () => {
    const kill = (pid: number | undefined) =>
      pg.admin("SELECT pg_terminate_backend($1)", [pid ?? 0]);

    it(
      "between transactions: the next is refused with connection_lost, and so is every one after",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        try {
          await kill(await backendPid(s));
          expect(await codeOf(s.write(async () => {}))).toBe("connection_lost");
          expect(await codeOf(s.read(async () => {}))).toBe("connection_lost");
        } finally {
          await s.close();
        }
        // Closed and opened again, the tenant is as it was.
        await withStore(db, async (again) =>
          expect(again.formatVersion).toBe(STORAGE_FORMAT_VERSION),
        );
      },
      T,
    );

    it(
      "inside a write, before the commit: connection_lost, and nothing of it is committed",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
        try {
          let inner: unknown;
          const outer = await s
            .write(async (tx) => {
              await tx.query("INSERT INTO t VALUES (1)");
              const pid = (await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]
                ?.p;
              await kill(pid);
              await tx.query("INSERT INTO t VALUES (2)").catch((e: unknown) => {
                inner = e;
                throw e;
              });
            })
            .catch((e: unknown) => e);
          expect((inner as PostgresStoreError).code).toBe("connection_lost");
          expect((outer as PostgresStoreError).code).toBe("connection_lost");
          expect(await codeOf(s.write(async () => {}))).toBe("connection_lost");
        } finally {
          await s.close();
        }
        await withStore(db, async (again) => expect(await count(again, "t")).toBe(0));
      },
      T,
    );

    it(
      "inside a write, with the statement's error swallowed: still connection_lost, not a commit",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
        try {
          expect(
            await codeOf(
              s.write(async (tx) => {
                await tx.query("INSERT INTO t VALUES (1)");
                const pid = (await tx.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]
                  ?.p;
                await kill(pid);
                await tx.query("INSERT INTO t VALUES (2)").catch(() => {});
              }),
            ),
          ).toBe("connection_lost");
        } finally {
          await s.close();
        }
        await withStore(db, async (again) => expect(await count(again, "t")).toBe(0));
      },
      T,
    );

    it(
      "at the commit: commit_unknown, told apart from connection_lost; the store is failed",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        // A deferred trigger runs as the transaction commits: it ends the connection from inside
        // the COMMIT, after the store has sent it and before the server has answered.
        await s.write((tx) =>
          tx.exec(`
            CREATE TABLE t (x INT);
            CREATE TABLE fatal (x INT);
            CREATE FUNCTION end_connection() RETURNS trigger LANGUAGE plpgsql AS $f$
              BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); RETURN NULL; END $f$;
            CREATE CONSTRAINT TRIGGER at_commit AFTER INSERT ON fatal
              DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION end_connection();`),
        );
        try {
          let returned = false;
          const e = await s
            .write(async (tx) => {
              await tx.query("INSERT INTO t VALUES (1)");
              await tx.query("INSERT INTO fatal VALUES (1)");
              returned = true;
            })
            .catch((x: unknown) => x);
          // The callback finished without an error: what failed is the COMMIT.
          expect(returned).toBe(true);
          expect(e).toBeInstanceOf(PostgresStoreError);
          expect((e as PostgresStoreError).code).toBe("commit_unknown");
          expect(await codeOf(s.write(async () => {}))).toBe("connection_lost");
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "a commit the database refuses is not in doubt: query_failed with its SQLSTATE, and the store goes on",
      async () => {
        await withStore(pg.name(), async (s) => {
          await s.write((tx) =>
            tx.exec(`CREATE TABLE p (id INT PRIMARY KEY);
              CREATE TABLE c (p INT REFERENCES p (id) DEFERRABLE INITIALLY DEFERRED)`),
          );
          const e = await s
            .write(async (tx) => {
              await tx.query("INSERT INTO c VALUES (1)");
            })
            .catch((x: unknown) => x);
          expect((e as PostgresStoreError).code).toBe("query_failed");
          expect((e as PostgresStoreError).sqlState).toBe("23503");
          expect(await count(s, "c")).toBe(0);
          await s.write((tx) => tx.query("INSERT INTO p VALUES (1)"));
          expect(await count(s, "p")).toBe(1);
        });
      },
      T,
    );
  });

  // Statements run with one bound on their lock waits (Tx.execBounded; 02-architecture §7
  // «Dropping a table waits a bounded time»): each statement's lock_timeout what is left, none begun once nothing is, the
  // setting put back. Other sessions hold the tables' locks.
  describe("execBounded", () => {
    /** A session of its own holding `table` in ACCESS SHARE until `release`. */
    async function holding(db: string, table: string) {
      const c = await Connection.connect(pg.cell, db);
      await c.run("BEGIN");
      await c.run(`LOCK TABLE ${table} IN ACCESS SHARE MODE`);
      return {
        release: async () => {
          await c.run("COMMIT").catch(() => {});
          await c.end();
        },
      };
    }
    const tablesIn = async (db: string) =>
      (
        await pg.sql(
          db,
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('b_one', 'b_two') ORDER BY 1",
        )
      ).rows.map((r) => r["tablename"]);

    it(
      "waits at most the bound in all: a wait that ended spends it, the next is refused (55P03) when it runs out, nothing dropped",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE b_one (x INT); CREATE TABLE b_two (x INT)"));
          const one = await holding(db, "b_one");
          const two = await holding(db, "b_two");
          try {
            // The first lock comes free after 600 ms, the second not at all: with one bound of
            // 1000 ms the second waits only what is left (400 ms); with 1000 ms each it would wait
            // 1000 ms more.
            const freed = new Promise((r) => setTimeout(r, 600)).then(() => one.release());
            const at = performance.now();
            const e = await s
              .write((tx) =>
                (tx.execBounded as NonNullable<typeof tx.execBounded>)(
                  ["DROP TABLE b_one", "DROP TABLE b_two"],
                  1000,
                ),
              )
              .then(
                () => undefined,
                (x: unknown) => x,
              );
            const waited = performance.now() - at;
            await freed;
            expect(e).toMatchObject({ sqlState: "55P03" });
            expect(waited).toBeGreaterThan(800);
            expect(waited).toBeLessThan(1400);
          } finally {
            await one.release();
            await two.release();
          }
          expect(await tablesIn(db)).toEqual(["b_one", "b_two"]);
        });
      },
      T,
    );

    it(
      "within the bound, done; the setting the session had is what it has after; a bound of nothing begins none",
      async () => {
        const db = pg.name();
        await withStore(db, async (s) => {
          await s.write((tx) => tx.exec("CREATE TABLE b_one (x INT); CREATE TABLE b_two (x INT)"));
          await s.write((tx) => tx.exec("SET lock_timeout = '1234ms'"));
          const setting = () =>
            s.read(async (tx) =>
              String(
                (await tx.query<{ v: string }>("SELECT current_setting('lock_timeout') AS v"))
                  .rows[0]?.v,
              ),
            );
          await s.write((tx) =>
            (tx.execBounded as NonNullable<typeof tx.execBounded>)(["DROP TABLE b_one"], 1000),
          );
          expect(await setting()).toBe("1234ms");
          expect(await tablesIn(db)).toEqual(["b_two"]);
          const e = await s
            .write((tx) =>
              (tx.execBounded as NonNullable<typeof tx.execBounded>)(["DROP TABLE b_two"], 0),
            )
            .then(
              () => undefined,
              (x: unknown) => x,
            );
          expect(e).toMatchObject({ sqlState: "55P03" });
          expect(await tablesIn(db)).toEqual(["b_two"]);
          expect(await setting()).toBe("1234ms");
        });
      },
      T,
    );
  });

  describe("closing", () => {
    it(
      "waits for the transaction in progress, refuses what is asked after, and may be asked twice",
      async () => {
        const db = pg.name();
        const s = await backend.open(pg.ref(db), { create: true });
        await s.write((tx) => tx.exec("CREATE TABLE t (x INT)"));
        let inside: () => void = () => {};
        const started = new Promise<void>((r) => {
          inside = r;
        });
        const w = s.write(async (tx) => {
          inside();
          await new Promise((r) => setTimeout(r, 50));
          await tx.query("INSERT INTO t VALUES (1)");
        });
        await started;
        const closing = s.close();
        expect(await codeOf(s.write(async () => {}))).toBe("store_closed");
        await w;
        await closing;
        await s.close();
        expect(await codeOf(s.read(async () => {}))).toBe("store_closed");
        // Closed: its connection ended.
        expect(await connectionsLeft(db)).toBe(0);
        expect((await pg.sql(db, "SELECT count(*)::int4 AS n FROM t")).rows[0]?.["n"]).toBe(1);
      },
      T,
    );
  });
});
