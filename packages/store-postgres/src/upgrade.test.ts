// The in-place upgrade of a store on a PostgreSQL server (02-architecture §8 «Format versions, export, import and restore»;
// kernel store/upgrade.ts): opened by a version of a later format, a store is upgraded, its format
// read again under the tenant's lock first, each step a write transaction under that lock whose
// last statement sets the format. Most cases give the backend a format and steps of their own
// (PostgresBackendOptions `formatUpgrade`); one runs the kernel's step from format 5 with a fault in
// its log tables' part, to see how a failed proof that the log is unchanged is told.

import {
  createOpsContext,
  createTenant,
  META_KEYS,
  OLDEST_UPGRADABLE_FORMAT,
  runUpgradeStep,
  type SqlUpgradeStep,
  STORAGE_FORMAT_VERSION,
  sqlStep,
  type UpgradeStepSpec,
  type UpgradeTx,
} from "@fluxvita/saveslot-kernel";
import { toFormat5InTx } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import { PostgresBackend, type PostgresTenantStore, WRITE_LOCK } from "./backend.ts";
import { Connection } from "./connection.ts";
import { PostgresStoreError } from "./errors.ts";
import { CELL, testCell, testPostgres } from "./testing/test-postgres.fixture.ts";

const T = 60_000;
const F = STORAGE_FORMAT_VERSION;

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PostgresStoreError) return e.code;
    throw e;
  }
  return "no error";
}

const step = (from: number, ...statements: string[]): SqlUpgradeStep => ({
  from,
  statements,
});

type Seen = {
  event: string;
  fields: Readonly<Record<string, string | number>>;
};

const cell = testCell();

describe.skipIf(cell === undefined)("against a server", () => {
  const pg = testPostgres(cell);

  /** A backend of format `format` with `steps`, its events kept in `seen`. */
  const backend = (seen: Seen[] = [], format?: number, steps: readonly UpgradeStepSpec[] = []) =>
    new PostgresBackend({
      cells: { [CELL]: pg.cell },
      ...(format !== undefined ? { formatUpgrade: { format, steps } } : {}),
      onEvent: (event, fields) => {
        seen.push({ event, fields });
      },
    });

  /** A new store of the kernel's format, closed. */
  async function made(): Promise<string> {
    const db = pg.name();
    const s = await pg.backend.open(pg.ref(db), { create: true });
    await s.close();
    return db;
  }

  const formatIn = async (db: string) =>
    Number(
      (await pg.sql(db, "SELECT value FROM meta WHERE key = $1", [META_KEYS.storageFormat]))
        .rows[0]?.["value"],
    );

  const tablesIn = async (db: string) =>
    (
      await pg.sql(
        db,
        "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'up\\_%' ORDER BY 1",
      )
    ).rows.map((r) => r["t"]);

  const closing = async (s: PostgresTenantStore | undefined) => {
    await s?.close();
  };

  describe("a store of an older format is upgraded when opened", () => {
    it(
      "one step: upgraded before the store is returned; opened again, nothing to do",
      async () => {
        const db = await made();
        const seen: Seen[] = [];
        const s = await backend(seen, F + 1, [
          step(F, "CREATE TABLE up_a (x int)", "INSERT INTO up_a VALUES (1)"),
        ]).open(pg.ref(db), {});
        try {
          expect(s.formatVersion).toBe(F + 1);
          expect(await formatIn(db)).toBe(F + 1);
          expect(await tablesIn(db)).toEqual(["up_a"]);
        } finally {
          await s.close();
        }
        expect(seen.map((x) => x.event)).toEqual(["upgrading", "upgrade_step", "upgraded"]);
        expect(seen[0]?.fields).toEqual({ database: db, from: F, to: F + 1 });
        expect(seen[1]?.fields).toEqual({ database: db, from: F, to: F + 1 });
        expect(seen[2]?.fields).toMatchObject({ database: db, from: F, to: F + 1 });
        const again: Seen[] = [];
        const t = await backend(again, F + 1, [step(F, "SELECT 1/0")]).open(pg.ref(db), {});
        await t.close();
        expect(again).toEqual([]);
      },
      T,
    );

    it(
      "the opening's bound on its waits holds for the opening after the upgrade too",
      async () => {
        const db = await made();
        let go = () => {};
        const held = new Promise<void>((r) => {
          go = r;
        });
        let other: Promise<unknown> | undefined;
        const b = new PostgresBackend({
          cells: { [CELL]: pg.cell },
          formatUpgrade: { format: F + 1, steps: [step(F, "SELECT pg_sleep(1.5)")] },
          onEvent: (event) => {
            // Another connection, queued behind the upgrade for the tenant's lock, has it next.
            if (event !== "upgrading") return;
            other = new Promise((r) => setTimeout(r, 500)).then(async () => {
              const c = await Connection.connect(pg.cell, db);
              try {
                await c.run(`SELECT pg_advisory_lock(${WRITE_LOCK[0]}, ${WRITE_LOCK[1]})`);
                await held;
              } finally {
                await c.end();
              }
            });
          },
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<string>((r) => {
          timer = setTimeout(() => r("still waiting"), 15_000);
        });
        const opening = b.open(pg.ref(db), { lockWaitMs: 1_000 }).then(
          async (s) => {
            await s.close();
            return "opened";
          },
          (e: { sqlState?: string }) => e.sqlState,
        );
        try {
          expect(await Promise.race([opening, late])).toBe("55P03");
        } finally {
          clearTimeout(timer);
          go();
          await opening;
          await other;
        }
        expect(await formatIn(db)).toBe(F + 1);
      },
      T,
    );

    it(
      "two steps, one after the other",
      async () => {
        const db = await made();
        const s = await backend([], F + 2, [
          step(F + 1, "CREATE TABLE up_c (x int REFERENCES up_b (x))"),
          step(F, "CREATE TABLE up_b (x int PRIMARY KEY)"),
        ]).open(pg.ref(db), {});
        await s.close();
        expect(await formatIn(db)).toBe(F + 2);
        expect(await tablesIn(db)).toEqual(["up_b", "up_c"]);
      },
      T,
    );
  });

  describe("an upgrade that fails leaves the store of the format of its last step done", () => {
    it(
      "a step that fails is told as upgrade_failed with the step and the SQLSTATE, never the database's message",
      async () => {
        const db = await made();
        const seen: Seen[] = [];
        // The database's message quotes the value it refused: as a stored value would be quoted.
        const failed = await backend(seen, F + 1, [step(F, "SELECT 'MARK-3c9e-stored'::int")])
          .open(pg.ref(db), {})
          .then(
            () => undefined,
            (e: unknown) => e,
          );
        expect(failed).toMatchObject({
          code: "upgrade_failed",
          step: `${F}->${F + 1}`,
          sqlState: "22P02",
        });
        expect(seen.at(-1)).toEqual({
          event: "upgrade_failed",
          fields: { database: db, step: `${F}->${F + 1}`, sql_state: "22P02" },
        });
        expect(JSON.stringify(seen)).not.toContain("MARK-3c9e");
        expect(await formatIn(db)).toBe(F);
      },
      T,
    );

    it(
      "the second of two steps fails: upgrade_failed, the first stays done; the open after goes on from there",
      async () => {
        const db = await made();
        const first = step(F, "CREATE TABLE up_d (x int)");
        const failed = await backend([], F + 2, [
          first,
          step(F + 1, "CREATE TABLE up_e (x int)", "SELECT 1/0"),
        ])
          .open(pg.ref(db), {})
          .then(
            () => undefined,
            (e: unknown) => e,
          );
        expect(failed).toBeInstanceOf(PostgresStoreError);
        expect((failed as PostgresStoreError).code).toBe("upgrade_failed");
        // The database's own SQLSTATE (division_by_zero), and the step in the message.
        expect((failed as PostgresStoreError).sqlState).toBe("22012");
        expect((failed as PostgresStoreError).message).toContain(`format ${F + 1} to ${F + 2}`);
        expect(await formatIn(db)).toBe(F + 1);
        expect(await tablesIn(db)).toEqual(["up_d"]);
        const s = await backend([], F + 2, [first, step(F + 1, "CREATE TABLE up_e (x int)")]).open(
          pg.ref(db),
          {},
        );
        await s.close();
        expect(await formatIn(db)).toBe(F + 2);
        expect(await tablesIn(db)).toEqual(["up_d", "up_e"]);
      },
      T,
    );

    it(
      "a format older than any released version wrote is refused: format_too_old",
      async () => {
        const db = await made();
        await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
          String(OLDEST_UPGRADABLE_FORMAT - 1),
          META_KEYS.storageFormat,
        ]);
        expect(
          await codeOf(
            backend([], F + 1, [step(OLDEST_UPGRADABLE_FORMAT - 1), step(F)]).open(pg.ref(db), {}),
          ),
        ).toBe("format_too_old");
      },
      T,
    );

    /** Opens a store of the kernel's format with `steps`: the error, events, and the store after. */
    async function refused(steps: readonly SqlUpgradeStep[]) {
      const db = await made();
      const seen: Seen[] = [];
      const failed = await backend(seen, F + 1, steps)
        .open(pg.ref(db), {})
        .then(
          async (opened) => {
            await opened.close();
            return undefined;
          },
          (e: unknown) => e as PostgresStoreError,
        );
      return { failed, seen, format: await formatIn(db), tables: await tablesIn(db) };
    }

    it(
      "a statement ending the transaction half way is refused before it is sent; the store stays as it was, no SQLSTATE",
      async () => {
        const r = await refused([
          step(F, "CREATE TABLE up_t (x int)", "COMMIT", "CREATE TABLE up_u (x int)"),
        ]);
        expect(r.failed?.code).toBe("upgrade_failed");
        expect(String(r.failed)).toContain("COMMIT controls the transaction");
        expect(r.failed?.sqlState).toBeUndefined();
        expect(r.seen.find((x) => x.event === "upgrade_failed")?.fields).toEqual({
          database: expect.any(String),
          step: `${F}->${F + 1}`,
        });
        expect([r.format, r.tables]).toEqual([F, []]);
      },
      T,
    );

    it.each([
      [
        "an identifier with $ in it",
        "CREATE TABLE up_a$b$c (x int); COMMIT; CREATE TABLE up_v (x int)",
      ],
      ["an escape string", "CREATE TABLE up_w (x int); SELECT E'a\\''; COMMIT; SELECT 1/0"],
      ["a nested comment", "CREATE TABLE up_x (x int); /* /* */ ' */ COMMIT; SELECT 1/0"],
    ])(
      "a COMMIT behind %s in one text: the database refuses a second statement; nothing is committed",
      async (_, text) => {
        const r = await refused([step(F, text)]);
        expect(r.failed?.code).toBe("upgrade_failed");
        expect([r.format, r.tables]).toEqual([F, []]);
      },
      T,
    );

    it(
      "a step is given the backend it runs on: one for PGlite fails here, with no SQLSTATE",
      async () => {
        const here = await refused([
          { ...step(F, "CREATE TABLE up_y (x int)"), backend: "postgres" },
        ]);
        expect(here.failed).toBeUndefined();
        const there = await refused([
          { ...step(F, "CREATE TABLE up_z (x int)"), backend: "pglite" },
        ]);
        expect(String(there.failed)).toContain("is for pglite, given postgres");
        expect(there.failed?.sqlState).toBeUndefined();
        expect([there.format, there.tables]).toEqual([F, []]);
      },
      T,
    );

    it(
      "both too old and of other session settings: format_too_old (the format is checked first)",
      async () => {
        const db = await made();
        await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
          String(OLDEST_UPGRADABLE_FORMAT - 1),
          META_KEYS.storageFormat,
        ]);
        await pg.sql(db, "UPDATE meta SET value = $1 WHERE key = $2", [
          JSON.stringify(["SET TIME ZONE 'Asia/Shanghai'"]),
          META_KEYS.sessionSettings,
        ]);
        expect(
          await codeOf(
            backend([], F + 1, [step(OLDEST_UPGRADABLE_FORMAT - 1), step(F)]).open(pg.ref(db), {}),
          ),
        ).toBe("format_too_old");
      },
      T,
    );
  });

  const TENANT = `tn_${"5".repeat(26)}`;

  /** A store with a tenant made (events in its log), taken back to format 5, closed. */
  async function atFormat5(): Promise<string> {
    const db = pg.name();
    const s = await pg.backend.open(pg.ref(db), { create: true });
    try {
      await createTenant(
        s,
        createOpsContext({
          tenant: TENANT,
          actor: `u_${"3".repeat(26)}`,
          trigger: null,
          task: "w",
          visibility: { kind: "all" },
          idempotency_window: 600_000,
          idempotency_key_window: 86_400_000,
          now: "2026-11-06T07:00:00.000Z",
          confirmation: null,
        }),
      );
      await s.write((tx) => toFormat5InTx(tx));
    } finally {
      await s.close();
    }
    return db;
  }

  const logTablesIn = async (db: string) =>
    (
      await pg.sql(
        db,
        `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'
          AND tablename IN ('events', 'content', 'log_events', 'log_content') ORDER BY 1`,
      )
    ).rows.map((r) => r["t"]);

  // The kernel's step from format 5 to 6 proves the log unchanged; when the proof fails, the error
  // and the event say which class of mismatch and at which `seq`, never a value, and there is no
  // SQLSTATE: it is not a statement that failed (02-architecture §8 «Failure»).
  describe("the step from format 5 to 6, its proof that the log is unchanged failing", () => {
    it(
      "a header changed in the new table: upgrade_failed with the class and seq, no SQLSTATE, told without a value; left of format 5, upgraded at the next open",
      async () => {
        const db = await atFormat5();
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([5, ["content", "events"]]);
        const seen: Seen[] = [];
        // The step to 6 with a fault, and no step after it.
        const failed = await backend(seen, 6, [
          { from: 5, logTablesFault: { kind: "alter_header", seq: 1 } },
        ])
          .open(pg.ref(db), {})
          .then(
            async (opened) => {
              await opened.close();
              return undefined;
            },
            (e: unknown) => e,
          );
        expect(failed).toBeInstanceOf(PostgresStoreError);
        const e = failed as PostgresStoreError;
        expect({ code: e.code, step: e.step, sqlState: e.sqlState, mismatch: e.mismatch }).toEqual({
          code: "upgrade_failed",
          step: "5->6",
          sqlState: undefined,
          mismatch: { class: "header", seq: 1 },
        });
        expect(seen.at(-1)).toEqual({
          event: "upgrade_failed",
          fields: { database: db, step: "5->6", mismatch: "header", seq: 1 },
        });
        // The header names the tenant: neither the error nor the event quotes it.
        expect(e.message).not.toContain(TENANT);
        expect(JSON.stringify(seen)).not.toContain(TENANT);
        // Rolled back whole: format 5, its old tables, no new ones.
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([5, ["content", "events"]]);

        // The kernel's own step, without the fault: upgraded at the next open.
        const t = await pg.backend.open(pg.ref(db), {});
        await t.close();
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([
          F,
          ["log_content", "log_events"],
        ]);
      },
      T,
    );
  });

  // The step's last part drops the old log tables (02-architecture §8 «The log's tables in the 5 → 6 step»):
  // another session that has read one holds a lock the drop waits for, under the tenant's lock; the
  // wait is bounded, and past it the step rolls back whole. An object that depends on an old table
  // fails the drop the same way.
  describe("dropping the old log tables at the end of the step from format 5 to 6", () => {
    const openFails = (db: string) =>
      pg.backend.open(pg.ref(db), {}).then(
        async (opened) => {
          await opened.close();
          return undefined;
        },
        (e: unknown) => e,
      );

    it(
      "another session holding an old table: the drop waits at most its bound, then the step rolls back (55P03), format 5; upgraded once it is gone",
      async () => {
        const db = await atFormat5();
        const other = await Connection.connect(pg.cell, db);
        await other.run("BEGIN");
        await other.run("LOCK TABLE content IN ACCESS SHARE MODE");
        try {
          const started = Date.now();
          const failed = await openFails(db);
          const waited = Date.now() - started;
          expect(failed).toBeInstanceOf(PostgresStoreError);
          expect({
            code: (failed as PostgresStoreError).code,
            sqlState: (failed as PostgresStoreError).sqlState,
          }).toEqual({ code: "upgrade_failed", sqlState: "55P03" });
          // The bound (5 s), not the other session's end.
          expect(waited).toBeGreaterThanOrEqual(4_000);
          expect(waited).toBeLessThan(30_000);
          expect([await formatIn(db), await logTablesIn(db)]).toEqual([5, ["content", "events"]]);
        } finally {
          await other.run("COMMIT").catch(() => {});
          await other.end();
        }
        const t = await pg.backend.open(pg.ref(db), {});
        await t.close();
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([
          F,
          ["log_content", "log_events"],
        ]);
      },
      T,
    );

    it(
      "a view on an old table: the drop is refused (2BP01), the step rolls back, format 5; upgraded once the view is gone",
      async () => {
        const db = await atFormat5();
        await pg.sql(db, "CREATE VIEW deployer_report AS SELECT seq, type FROM events");
        const failed = await openFails(db);
        expect({
          code: (failed as PostgresStoreError).code,
          sqlState: (failed as PostgresStoreError).sqlState,
        }).toEqual({ code: "upgrade_failed", sqlState: "2BP01" });
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([5, ["content", "events"]]);
        await pg.sql(db, "DROP VIEW deployer_report");
        const t = await pg.backend.open(pg.ref(db), {});
        await t.close();
        expect([await formatIn(db), await logTablesIn(db)]).toEqual([
          F,
          ["log_content", "log_events"],
        ]);
      },
      T,
    );
  });

  // An older version is kept from a newer format by the format each read and write checks
  // (02-architecture §7): no opener takes the tenant from another.
  describe("one format at a time", () => {
    it(
      "an older version holding the store is refused at its next write and read once a newer one upgraded it: format_too_new, nothing written",
      async () => {
        const db = await made();
        const old = await pg.backend.open(pg.ref(db), {});
        let next: PostgresTenantStore | undefined;
        try {
          await old.write((tx) => tx.exec("CREATE TABLE up_h (x int)"));
          next = await backend([], F + 1, [step(F, "CREATE TABLE up_i (x int)")]).open(
            pg.ref(db),
            {},
          );
          expect(await codeOf(old.write((tx) => tx.query("INSERT INTO up_h VALUES (1)")))).toBe(
            "format_too_new",
          );
          expect(await codeOf(old.read((tx) => tx.query("SELECT 1")))).toBe("format_too_new");
          expect(await formatIn(db)).toBe(F + 1);
          expect((await pg.sql(db, "SELECT count(*)::int4 AS n FROM up_h")).rows[0]?.["n"]).toBe(0);
        } finally {
          await closing(next);
          await old.close();
        }
      },
      T,
    );

    it(
      "an older version waiting on the lock while a newer one is in its step: format_too_new; the newer goes on",
      async () => {
        const db = await made();
        const epochIn = async () =>
          Number(
            (await pg.sql(db, "SELECT value FROM meta WHERE key = $1", [META_KEYS.ownershipEpoch]))
              .rows[0]?.["value"],
          );
        const newer = backend([], F + 1, [
          step(F, "SELECT pg_sleep(1.5)", "CREATE TABLE up_l (x int)"),
        ])
          .open(pg.ref(db), {})
          .then(
            (s) => s,
            (e: unknown) => e,
          );
        const activity = async (where: string) =>
          (
            await pg.admin(
              `SELECT count(*)::int4 AS n FROM pg_stat_activity WHERE datname = $1 AND ${where}`,
              [db],
            )
          ).rows[0]?.["n"];
        for (let i = 0; i < 200 && (await activity("query LIKE 'SELECT pg_sleep%'")) !== 1; i++) {
          await new Promise((r) => setTimeout(r, 20));
        }
        // The older version (the kernel's format, no step) reads format F without the lock, then
        // waits on the lock the newer one's step holds.
        const older = pg.backend.open(pg.ref(db), {}).then(
          (s) => s,
          (e: unknown) => e,
        );
        let waited = false;
        for (let i = 0; i < 200 && !waited; i++) {
          waited = (await activity("wait_event_type = 'Lock' AND wait_event = 'advisory'")) === 1;
          if (!waited) await new Promise((r) => setTimeout(r, 20));
        }
        expect(waited).toBe(true);
        expect(await activity("query LIKE 'SELECT pg_sleep%'")).toBe(1);
        const n = await newer;
        const o = await older;
        expect(n).not.toBeInstanceOf(Error);
        const s = n as PostgresTenantStore;
        try {
          expect(o).toBeInstanceOf(PostgresStoreError);
          expect((o as PostgresStoreError).code).toBe("format_too_new");
          // The local mode's epoch row, as made: nothing here reads or raises it.
          expect(await epochIn()).toBe(0);
          expect(await formatIn(db)).toBe(F + 1);
          await s.write((tx) => tx.query("INSERT INTO up_l VALUES (1)"));
        } finally {
          await s.close();
        }
      },
      T,
    );

    it(
      "a second opener while the first is in a step: each step is done once; both open and go on writing",
      async () => {
        const db = await made();
        // The first step is slow, and fails when done twice (the second CREATE TABLE of a name).
        const steps = [
          step(F, "SELECT pg_sleep(1.5)", "CREATE TABLE up_j (x int)"),
          step(F + 1, "CREATE TABLE up_k (x int)"),
        ];
        const first = backend([], F + 2, steps)
          .open(pg.ref(db), {})
          .then(
            (s) => s,
            (e: unknown) => e,
          );
        // The first is in its step: the second reads the format before it is done (the format
        // still F), waits on the lock, and finds each step done that the first did.
        for (let i = 0; i < 200; i++) {
          const r = await pg.admin(
            "SELECT count(*)::int4 AS n FROM pg_stat_activity WHERE datname = $1 AND query LIKE 'SELECT pg_sleep%'",
            [db],
          );
          if (r.rows[0]?.["n"] === 1) break;
          await new Promise((r) => setTimeout(r, 20));
        }
        const second = await backend([], F + 2, steps).open(pg.ref(db), {});
        try {
          const a = await first;
          expect(a).not.toBeInstanceOf(Error);
          const firstStore = a as PostgresTenantStore;
          try {
            expect(await formatIn(db)).toBe(F + 2);
            expect(await tablesIn(db)).toEqual(["up_j", "up_k"]);
            await second.write((tx) => tx.query("INSERT INTO up_j VALUES (1)"));
            await firstStore.write((tx) => tx.query("INSERT INTO up_j VALUES (2)"));
          } finally {
            await firstStore.close();
          }
        } finally {
          await second.close();
        }
      },
      T,
    );
  });

  describe("the guard against real transactions", () => {
    it(
      "a statement ending the step's transaction that the keyword check lets through is caught right after it, by the transaction's ID",
      async () => {
        const db = await made();
        const c = await Connection.connect(pg.cell, db);
        try {
          for (let i = 0; i < 20; i++) {
            await c.run("BEGIN");
            // The transaction runs `COMMIT` where the step sent `SELECT 'slip'`.
            const tx: UpgradeTx = {
              query: async (sql, params) => {
                const r = await c.run(sql === "SELECT 'slip'" ? "COMMIT" : sql, params ?? []);
                return { rows: r.rows as never[] };
              },
            };
            const step = sqlStep({
              from: F,
              statements: ["SELECT 1", "SELECT 'slip'", `CREATE TABLE up_ro_${i} (x int)`],
            });
            const failed = await runUpgradeStep(step, tx, { backend: "postgres" }).then(
              () => undefined,
              (e: unknown) => e,
            );
            await c.run("ROLLBACK").catch(() => {});
            expect(String(failed), String(i)).toContain("left its transaction");
          }
        } finally {
          await c.end();
        }
        expect(await tablesIn(db)).toEqual([]);
      },
      T,
    );

    it(
      "what a step leaves on its connection (a setting, a session's lock) does not reach the store opened after the upgrade",
      async () => {
        const db = await made();
        const s = await backend([], F + 1, [
          step(
            F,
            "SELECT set_config('statement_timeout', '4321', false)",
            "SELECT pg_advisory_lock(4242)",
          ),
        ]).open(pg.ref(db), {});
        try {
          const r = await s.read((tx) =>
            tx.query<{ v: string; locks: string }>(
              `SELECT current_setting('statement_timeout') AS v,
                 (SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND objid = 4242)::text AS locks`,
            ),
          );
          expect(r.rows[0]?.v).not.toBe("4321ms");
          expect(r.rows[0]?.locks).toBe("0");
          expect(await formatIn(db)).toBe(F + 1);
        } finally {
          await s.close();
        }
      },
      T,
    );
  });
});
