// The files of the database directory that belong to no relation (02-architecture §8 «A full disk»,
// «Files left by a crash or a full disk in local mode»): compared at each open, before an upgrade's hook, and told to
// the caller (`onStrayFiles`) and to the hook (`UpgradeAhead` `stray`).

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STORAGE_FORMAT_VERSION } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { PGDATA_DIR, type PgliteTenantStore, type UpgradeAhead } from "./backend.ts";
import type { StrayFiles } from "./protocol.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const roots: string[] = [];
function tenantDir(): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-stray-"));
  roots.push(root);
  return join(root, "tenant");
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, 120_000);

const ref = (dir: string) => ({ kind: "pglite", dir }) as const;
const F = STORAGE_FORMAT_VERSION;

/** The database directory of the store at `dir`, as the open store names it. */
async function databaseDir(dir: string, s: PgliteTenantStore): Promise<string> {
  const oid = await s.read(async (tx) => {
    const r = await tx.query<{ oid: string }>(
      "SELECT oid::text AS oid FROM pg_database WHERE datname = current_database()",
    );
    return r.rows[0]?.oid as string;
  });
  return join(dir, PGDATA_DIR, "base", oid);
}

/** A new store, closed, and its database directory. */
async function made(): Promise<{ dir: string; db: string }> {
  const dir = tenantDir();
  const s = await testBackend().open(ref(dir), { create: true });
  try {
    return { dir, db: await databaseDir(dir, s) };
  } finally {
    await s.close();
  }
}

/** Opens the store at `dir`, keeping what `onStrayFiles` is told; closed again. */
async function found(dir: string): Promise<(StrayFiles | undefined)[]> {
  const told: (StrayFiles | undefined)[] = [];
  const s = await testBackend().open(ref(dir), {
    onStrayFiles: (x, owner) => {
      told.push(x);
      // The owner token told is this open's, the one in `saveslot.owner`.
      expect(JSON.parse(readFileSync(join(dir, "saveslot.owner"), "utf8")).token).toBe(owner);
    },
  });
  await s.close();
  return told;
}

describe("files that belong to no relation, at each open", () => {
  it(
    "none in a store as made, once per open",
    async () => {
      const { dir } = await made();
      expect(await found(dir)).toEqual([{ count: 0, bytes: 0 }]);
    },
    T,
  );

  it(
    "a file node no relation has, with its segment and fork, counted with their size; a temporary relation's file and PostgreSQL's own files are not",
    async () => {
      const { dir, db } = await made();
      writeFileSync(join(db, "987654"), Buffer.alloc(8192));
      writeFileSync(join(db, "987654.1"), Buffer.alloc(100));
      writeFileSync(join(db, "987654_fsm"), Buffer.alloc(24));
      writeFileSync(join(db, "t3_987655"), Buffer.alloc(8192));
      // The temporary names PostgreSQL writes its own files under.
      writeFileSync(join(db, "pg_filenode.map.tmp"), Buffer.alloc(512));
      writeFileSync(join(db, "pg_internal.init.4242"), Buffer.alloc(512));
      expect(statSync(join(db, "PG_VERSION")).isFile()).toBe(true);
      expect(await found(dir)).toEqual([{ count: 3, bytes: 8192 + 100 + 24 }]);
    },
    T,
  );

  it(
    "a write transaction killed half way leaves its new table's files, found at the next open",
    async () => {
      const { dir } = await made();
      const s = await testBackend().open(ref(dir));
      const killed = s.write(async (tx) => {
        await tx.exec(
          "CREATE TABLE half_made AS SELECT g, repeat('x', 200) AS pad FROM generate_series(1, 20000) g",
        );
        await tx.exec("CHECKPOINT");
        await s.terminateWorker();
      });
      await expect(killed).rejects.toThrow();
      await s.close();
      const [after] = await found(dir);
      expect(after?.count).toBeGreaterThan(0);
      expect(after?.bytes).toBeGreaterThan(0);
    },
    T,
  );

  it(
    "before an upgrade: told once, ahead of the hook, which gets the same",
    async () => {
      const { dir, db } = await made();
      writeFileSync(join(db, "987654"), Buffer.alloc(8192));
      const order: string[] = [];
      const ahead: UpgradeAhead[] = [];
      const s = await testBackend({
        formatUpgrade: {
          format: F + 1,
          steps: [{ from: F, statements: ["CREATE TABLE up_s (x int)"] }],
        },
      }).open(ref(dir), {
        onStrayFiles: (x) => {
          order.push(`stray ${x?.count} ${x?.bytes}`);
        },
        beforeUpgrade: async (a) => {
          order.push("before");
          ahead.push(a);
        },
      });
      await s.close();
      expect(order).toEqual(["stray 1 8192", "before"]);
      expect(ahead[0]?.stray).toEqual({ count: 1, bytes: 8192 });
    },
    T,
  );
});
