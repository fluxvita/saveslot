// The in-place upgrade of a local store (02-architecture §8 «Format versions, export, import and restore»;
// kernel store/upgrade.ts): opened by a version of a later format, a store is upgraded step by step
// before it is returned, each step in a transaction of its own whose last statement sets the format.
// The kernel has no step yet (format 5 is the only one); these cases give the backend a format and
// steps of their own (PgliteBackendOptions `formatUpgrade`).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import {
  META_KEYS,
  OLDEST_UPGRADABLE_FORMAT,
  runUpgradeStep,
  type SqlUpgradeStep,
  STORAGE_FORMAT_VERSION,
  sqlStep,
  type UpgradeTx,
} from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import {
  PGDATA_DIR,
  type PgliteTenantStore,
  type StoreEvent,
  type UpgradeAhead,
} from "./backend.ts";
import { PgliteStoreError } from "./errors.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const roots: string[] = [];
function tenantDir(): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-upgrade-"));
  roots.push(root);
  return join(root, "tenant");
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, 120_000);

const ref = (dir: string) => ({ kind: "pglite", dir }) as const;
const F = STORAGE_FORMAT_VERSION;

type Seen = { event: StoreEvent; fields: Readonly<Record<string, string | number>> };

/** A backend of format `format` with `steps`, its store events kept in `seen`. */
const backend = (seen: Seen[], format?: number, steps: readonly SqlUpgradeStep[] = []) =>
  testBackend({
    analyze: "stale",
    ...(format !== undefined ? { formatUpgrade: { format, steps } } : {}),
    onEvent: (event, fields) => {
      seen.push({ event, fields });
    },
  });

/** A new store of the kernel's format, closed. */
async function made(): Promise<string> {
  const dir = tenantDir();
  const s = await backend([]).open(ref(dir), { create: true });
  await s.close();
  return dir;
}

const formatOf = (s: PgliteTenantStore) =>
  s.read(async (tx) => {
    const r = await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
      META_KEYS.storageFormat,
    ]);
    return Number(r.rows[0]?.value);
  });

const tables = (s: PgliteTenantStore) =>
  s.read(async (tx) => {
    const r = await tx.query<{ t: string }>(
      "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'up\\_%' ORDER BY 1",
    );
    return r.rows.map((x) => x.t);
  });

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PgliteStoreError) return e.code;
    throw e;
  }
  return "no error";
}

const step = (from: number, ...statements: string[]): SqlUpgradeStep => ({
  from,
  statements,
});

describe("a store of an older format is upgraded when opened", () => {
  it(
    "one step: upgraded before the store is returned, then analyzed; opened again, nothing to do",
    async () => {
      const dir = await made();
      const seen: Seen[] = [];
      const b = backend(seen, F + 1, [
        step(F, "CREATE TABLE up_a (x int)", "INSERT INTO up_a VALUES (1)"),
      ]);
      const s = await b.open(ref(dir));
      try {
        expect(s.formatVersion).toBe(F + 1);
        expect(await formatOf(s)).toBe(F + 1);
        expect(await tables(s)).toEqual(["up_a"]);
      } finally {
        await s.close();
      }
      expect(seen.map((x) => x.event)).toEqual([
        "upgrading",
        "upgrade_step",
        "upgraded",
        "analyzed",
      ]);
      expect(seen[0]?.fields).toEqual({ from: F, to: F + 1 });
      expect(seen[1]?.fields).toEqual({ from: F, to: F + 1 });
      expect(seen[2]?.fields).toMatchObject({ from: F, to: F + 1 });
      expect(seen[3]?.fields).toMatchObject({ at: "upgrade" });
      const again: Seen[] = [];
      const t = await backend(again, F + 1, [step(F, "SELECT 1/0")]).open(ref(dir));
      await t.close();
      expect(again.map((x) => x.event)).not.toContain("upgrading");
    },
    T,
  );

  it(
    "two steps, one after the other, each said before it is done; analyzed once, after the last",
    async () => {
      const dir = await made();
      const seen: Seen[] = [];
      const s = await backend(seen, F + 2, [
        step(F + 1, "CREATE TABLE up_c (x int REFERENCES up_b (x))"),
        step(F, "CREATE TABLE up_b (x int PRIMARY KEY)"),
      ]).open(ref(dir));
      try {
        expect(await formatOf(s)).toBe(F + 2);
        expect(await tables(s)).toEqual(["up_b", "up_c"]);
      } finally {
        await s.close();
      }
      expect(seen.map((x) => [x.event, x.fields["from"], x.fields["to"]])).toEqual([
        ["upgrading", F, F + 2],
        ["upgrade_step", F, F + 1],
        ["upgrade_step", F + 1, F + 2],
        ["upgraded", F, F + 2],
        ["analyzed", undefined, undefined],
      ]);
    },
    T,
  );

  it(
    "a postmaster.pid a killed start left empty: removed before the upgrade, which is done",
    async () => {
      const dir = await made();
      writeFileSync(join(dir, PGDATA_DIR, "postmaster.pid"), "");
      const seen: Seen[] = [];
      const s = await backend(seen, F + 1, [step(F, "CREATE TABLE up_a (x int)")]).open(ref(dir), {
        beforeUpgrade: async () => {},
      });
      try {
        expect(await formatOf(s)).toBe(F + 1);
        expect(await tables(s)).toEqual(["up_a"]);
      } finally {
        await s.close();
      }
      expect(seen.slice(0, 2).map((x) => x.event)).toEqual([
        "empty_lock_file_removed",
        "upgrading",
      ]);
    },
    T,
  );
});

describe("an upgrade that fails leaves the store of the format of its last step done", () => {
  it(
    "the second of two steps fails: upgrade_failed, the first stays done; the open after goes on from there",
    async () => {
      const dir = await made();
      const first = step(F, "CREATE TABLE up_d (x int)");
      const failed = await backend([], F + 2, [
        first,
        step(F + 1, "CREATE TABLE up_e (x int)", "SELECT 1/0"),
      ])
        .open(ref(dir))
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(failed).toBeInstanceOf(PgliteStoreError);
      expect((failed as PgliteStoreError).code).toBe("upgrade_failed");
      // The database's own SQLSTATE (division_by_zero), and the step in the message.
      expect((failed as PgliteStoreError).sqlState).toBe("22012");
      expect((failed as PgliteStoreError).message).toContain(`format ${F + 1} to ${F + 2}`);
      // What is there, read by a store of the format it is of.
      const s = await backend([], F + 1, [first]).open(ref(dir));
      try {
        expect(await formatOf(s)).toBe(F + 1);
        expect(await tables(s)).toEqual(["up_d"]);
      } finally {
        await s.close();
      }
      const t = await backend([], F + 2, [first, step(F + 1, "CREATE TABLE up_e (x int)")]).open(
        ref(dir),
      );
      try {
        expect(await formatOf(t)).toBe(F + 2);
        expect(await tables(t)).toEqual(["up_d", "up_e"]);
      } finally {
        await t.close();
      }
    },
    T,
  );

  it(
    "a step that fails half way leaves nothing of it: the table its first statement made is not there",
    async () => {
      const dir = await made();
      expect(
        await codeOf(
          backend([], F + 1, [step(F, "CREATE TABLE up_f (x int)", "SELECT 1/0")]).open(ref(dir)),
        ),
      ).toBe("upgrade_failed");
      const s = await backend([]).open(ref(dir));
      try {
        expect(await formatOf(s)).toBe(F);
        expect(await tables(s)).toEqual([]);
      } finally {
        await s.close();
      }
    },
    T,
  );
});

describe("before the upgrade, a caller's hook with PGlite shut down and the lock held", () => {
  it(
    "called once, with the directory, the formats and the ends as the store held them; then upgraded",
    async () => {
      const dir = await made();
      const before = await backend([]).open(ref(dir));
      const ends = await before.read(async (tx) => {
        const log = await tx.query<{ seq: unknown; header_hash: string }>(
          "SELECT seq, encode(header_hash, 'hex') AS header_hash FROM log_events ORDER BY seq DESC LIMIT 1",
        );
        const reads = await tx.query<{ n: unknown }>("SELECT max(n) AS n FROM read_log");
        const last = log.rows[0];
        const n = reads.rows[0]?.n;
        return {
          logEnd: last === undefined ? null : { seq: Number(last.seq), hash: last.header_hash },
          readsEnd: n === null || n === undefined ? null : Number(n),
        };
      });
      await before.close();
      const seen: Seen[] = [];
      const called: UpgradeAhead[] = [];
      let other = "";
      const s = await backend(seen, F + 1, [step(F, "CREATE TABLE up_h (x int)")]).open(ref(dir), {
        beforeUpgrade: async (ahead) => {
          called.push(ahead);
          // The directory's lock is held: another opener is refused.
          other = await codeOf(backend([]).open(ref(dir)));
        },
      });
      try {
        expect(called).toEqual([
          { dir, from: F, to: F + 1, marks: ends, stray: { count: 0, bytes: 0 } },
        ]);
        expect(other).toBe("store_locked");
        expect(await formatOf(s)).toBe(F + 1);
        expect(await tables(s)).toEqual(["up_h"]);
      } finally {
        await s.close();
      }
      expect(seen.map((x) => x.event).filter((e) => e.startsWith("upgrad"))).toEqual([
        "upgrading",
        "upgrade_backup",
        "upgrade_step",
        "upgraded",
      ]);
      expect(seen[1]?.fields).toEqual({ from: F, to: F + 1 });
    },
    T,
  );

  it(
    "a hook that throws: upgrade_failed, its error the cause, the store of its format; the next open upgrades",
    async () => {
      const dir = await made();
      const steps = [step(F, "CREATE TABLE up_i (x int)")];
      const boom = new Error("no room for the backup");
      const failed = await backend([], F + 1, steps)
        .open(ref(dir), {
          beforeUpgrade: async () => {
            throw boom;
          },
        })
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      expect(failed).toBeInstanceOf(PgliteStoreError);
      expect((failed as PgliteStoreError).code).toBe("upgrade_failed");
      expect((failed as PgliteStoreError).cause).toBe(boom);
      expect((failed as PgliteStoreError).message).toContain("no room for the backup");
      const plain = await backend([]).open(ref(dir));
      try {
        expect(await formatOf(plain)).toBe(F);
        expect(await tables(plain)).toEqual([]);
      } finally {
        await plain.close();
      }
      const s = await backend([], F + 1, steps).open(ref(dir));
      try {
        expect(await formatOf(s)).toBe(F + 1);
      } finally {
        await s.close();
      }
    },
    T,
  );

  it(
    "not called when there is nothing to upgrade",
    async () => {
      const dir = await made();
      let calls = 0;
      const s = await backend([]).open(ref(dir), {
        beforeUpgrade: async () => {
          calls++;
        },
      });
      await s.close();
      expect(calls).toBe(0);
    },
    T,
  );
});

describe("what is refused: before any upgrade, or in a step", () => {
  it(
    "a format older than any released version wrote: format_too_old; newer than the kernel's: format_too_new",
    async () => {
      const dir = await made();
      expect(await codeOf(backend([], F - 1).open(ref(dir)))).toBe("format_too_new");
      const s = await backend([]).open(ref(dir));
      await s.write((tx) =>
        tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
          String(OLDEST_UPGRADABLE_FORMAT - 1),
          META_KEYS.storageFormat,
        ]),
      );
      await s.close();
      expect(
        await codeOf(
          backend([], F + 1, [step(OLDEST_UPGRADABLE_FORMAT - 1), step(F)]).open(ref(dir)),
        ),
      ).toBe("format_too_old");
    },
    T,
  );

  it(
    "a store of a newer format than the kernel's (format 6 opened by a version knowing 5) is refused when opened, nothing changed",
    async () => {
      const dir = await made();
      const state = async () => {
        const s = await backend([]).open(ref(dir));
        try {
          return await s.read(async (tx) => ({
            meta: (
              await tx.query<{ key: string; value: string }>(
                "SELECT key, value FROM meta ORDER BY key",
              )
            ).rows,
            relations: (
              await tx.query(
                "SELECT relname, relkind FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY 1",
              )
            ).rows,
            functions: (
              await tx.query(
                "SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1",
              )
            ).rows,
          }));
        } finally {
          await s.close();
        }
      };
      // Each look at the store opens it, which takes ownership (the epoch goes up by one): the
      // refused opens in between must not have.
      const epoch = (x: { meta: readonly { key: string; value: string }[] }) =>
        Number(x.meta.find((m) => m.key === META_KEYS.ownershipEpoch)?.value);
      const rest = (x: Awaited<ReturnType<typeof state>>) => ({
        ...x,
        meta: x.meta.filter((m) => m.key !== META_KEYS.ownershipEpoch),
      });
      const before = await state();
      expect(await codeOf(backend([], F - 1).open(ref(dir)))).toBe("format_too_new");
      expect(
        await codeOf(backend([], F - 1, [step(F - 1, "CREATE TABLE up_n (x int)")]).open(ref(dir))),
      ).toBe("format_too_new");
      const after = await state();
      expect(rest(after)).toEqual(rest(before));
      expect(epoch(after)).toBe(epoch(before) + 1);
    },
    T,
  );

  it(
    "session settings other than the ones it was made with: session_settings_mismatch, nothing upgraded",
    async () => {
      const dir = await made();
      const s = await backend([]).open(ref(dir));
      await s.write((tx) =>
        tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
          JSON.stringify(["SET TIME ZONE 'Asia/Shanghai'"]),
          META_KEYS.sessionSettings,
        ]),
      );
      await s.close();
      const seen: Seen[] = [];
      expect(
        await codeOf(backend(seen, F + 1, [step(F, "CREATE TABLE up_g (x int)")]).open(ref(dir))),
      ).toBe("session_settings_mismatch");
      expect(seen.map((x) => x.event)).not.toContain("upgrading");
    },
    T,
  );

  /** Opens a store of the kernel's format with `steps`: the error, and the store as it was left. */
  async function refused(steps: readonly SqlUpgradeStep[]) {
    const dir = await made();
    const seen: Seen[] = [];
    const failed = await backend(seen, F + 1, steps)
      .open(ref(dir))
      .then(
        async (opened) => {
          await opened.close();
          return undefined;
        },
        (e: unknown) => e as PgliteStoreError,
      );
    // Upgraded, the store is of the next format; refused, of this one (and not upgraded again).
    const s = await (failed === undefined ? backend([], F + 1, steps) : backend([])).open(ref(dir));
    try {
      return { failed, seen, format: await formatOf(s), tables: await tables(s) };
    } finally {
      await s.close();
    }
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
    "a step is given the backend it runs on: one for PostgreSQL fails here, with no SQLSTATE",
    async () => {
      const here = await refused([{ ...step(F, "CREATE TABLE up_y (x int)"), backend: "pglite" }]);
      expect(here.failed).toBeUndefined();
      const there = await refused([
        { ...step(F, "CREATE TABLE up_z (x int)"), backend: "postgres" },
      ]);
      expect(String(there.failed)).toContain("is for postgres, given pglite");
      expect(there.failed?.sqlState).toBeUndefined();
      expect([there.format, there.tables]).toEqual([F, []]);
    },
    T,
  );

  it(
    "both too old and of other session settings: format_too_old (the format is checked first)",
    async () => {
      const dir = await made();
      const s = await backend([]).open(ref(dir));
      await s.write(async (tx) => {
        await tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
          String(OLDEST_UPGRADABLE_FORMAT - 1),
          META_KEYS.storageFormat,
        ]);
        await tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
          JSON.stringify(["SET TIME ZONE 'Asia/Shanghai'"]),
          META_KEYS.sessionSettings,
        ]);
      });
      await s.close();
      expect(
        await codeOf(
          backend([], F + 1, [step(OLDEST_UPGRADABLE_FORMAT - 1), step(F)]).open(ref(dir)),
        ),
      ).toBe("format_too_old");
    },
    T,
  );
});

describe("the guard against real transactions", () => {
  it(
    "a statement ending the step's transaction behind the guard's back is caught after it, every time, by the transaction's ID",
    async () => {
      // PGlite's clock counts milliseconds: a transaction begun within the same millisecond has
      // the same start time, so the start time alone would let most of these through.
      const pg = new PGlite();
      try {
        for (let i = 0; i < 100; i++) {
          let failed: unknown;
          try {
            await pg.transaction(async (raw) => {
              // A statement the keyword check lets through that ends the transaction anyway:
              // the transaction runs `COMMIT` where the step sent `SELECT 'slip'`.
              const tx: UpgradeTx = {
                query: async (sql, params) =>
                  (await raw.query(
                    sql === "SELECT 'slip'" ? "COMMIT" : sql,
                    params === undefined ? [] : [...params],
                  )) as never,
              };
              const step = sqlStep({
                from: 5,
                statements: ["SELECT 1", "SELECT 'slip'", `CREATE TABLE up_ro_${i} (x int)`],
              });
              failed = await runUpgradeStep(step, tx, { backend: "pglite" }).then(
                () => undefined,
                (e: unknown) => e,
              );
            });
          } catch {
            // The transaction was ended under the wrapper: its own end may complain.
          }
          expect(String(failed), String(i)).toContain("left its transaction");
          const t = await pg.query("SELECT to_regclass($1) AS t", [`up_ro_${i}`]);
          expect((t.rows[0] as { t: unknown }).t, String(i)).toBeNull();
        }
      } finally {
        await pg.close();
      }
    },
    T,
  );

  it(
    "what a step sets for the session does not reach the store opened after the upgrade",
    async () => {
      const dir = await made();
      const s = await backend([], F + 1, [
        step(F, "SELECT set_config('statement_timeout', '4321', false)"),
      ]).open(ref(dir));
      try {
        const r = await s.read((tx) =>
          tx.query<{ v: string }>("SELECT current_setting('statement_timeout') AS v"),
        );
        expect(r.rows[0]?.v).not.toBe("4321ms");
        expect(await formatOf(s)).toBe(F + 1);
      } finally {
        await s.close();
      }
    },
    T,
  );
});
