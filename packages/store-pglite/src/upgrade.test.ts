// The in-place upgrade of a local store (02-architecture §8 «格式版本、导出、导入与恢复»;
// kernel store/upgrade.ts): opened by a version of a later format, a store is upgraded step by step
// before it is returned, each step in a transaction of its own whose last statement sets the format.
// The kernel has no step yet (format 5 is the only one); these cases give the backend a format and
// steps of their own (PgliteBackendOptions `formatUpgrade`).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { META_KEYS, type SqlUpgradeStep, STORAGE_FORMAT_VERSION } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore, StoreEvent, UpgradeAhead } from "./backend.ts";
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
          "SELECT seq, header_hash FROM events ORDER BY seq DESC LIMIT 1",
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
        expect(called).toEqual([{ dir, from: F, to: F + 1, marks: ends }]);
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
          String(F - 1),
          META_KEYS.storageFormat,
        ]),
      );
      await s.close();
      expect(await codeOf(backend([], F + 1, [step(F - 1), step(F)]).open(ref(dir)))).toBe(
        "format_too_old",
      );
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
          String(F - 1),
          META_KEYS.storageFormat,
        ]);
        await tx.query("UPDATE meta SET value = $1 WHERE key = $2", [
          JSON.stringify(["SET TIME ZONE 'Asia/Shanghai'"]),
          META_KEYS.sessionSettings,
        ]);
      });
      await s.close();
      expect(await codeOf(backend([], F + 1, [step(F - 1), step(F)]).open(ref(dir)))).toBe(
        "format_too_old",
      );
    },
    T,
  );
});
