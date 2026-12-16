// The Artifact deletion register at a local tenant's opening (12-artifacts/04-lifecycle §2): the
// file made when there is none; an Artifact the register has as deleted, found in a data directory
// put back from a backup, deleted again and reported, and still gone at the next opening; after an
// import, re-deletion by the restore count. Fictional data.

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  currentRole,
  issueConnection,
  readTail,
  type StorageBackend,
  sessionRoleOf,
  sql,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "./app-storage.ts";
import { artifactRegisterFile, FileArtifactRegister } from "./artifact-register-file.ts";
import { controlDir } from "./local-control-plane.ts";
import { importLocalTenant } from "./local-import.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";

const T = 120_000;
const NOW = "2026-12-12T09:00:00.000Z";
const X = `ar_${"X".repeat(16)}`;
const root = mkdtempSync(join(tmpdir(), "saveslot-local-artifact-register-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let n = 0;
async function home(): Promise<string> {
  const h = join(root, `h${n++}`);
  await initLocalHome({ home: h, backend, lock: noLock, now: NOW });
  return h;
}

const open = new Set<LocalTenant>();
afterEach(async () => {
  for (const t of open) await closeLocalTenant(t).catch(() => {});
  open.clear();
}, T);

/** The tenant opened; what it deleted again, told. */
async function opened(h: string, again: string[] = []): Promise<LocalTenant> {
  const r = await openLocalTenant({
    home: h,
    backend,
    onArtifactDeletedAgain: (a) => again.push(a),
  });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  open.add(r.tenant);
  return r.tenant;
}
async function closed(t: LocalTenant): Promise<void> {
  open.delete(t);
  await closeLocalTenant(t);
}

const artifactsIn = (t: LocalTenant) =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
      (
        await a.query<{ id: string }>(`SELECT id FROM ${APP_SCHEMA}.artifacts ORDER BY id`)
      ).rows.map((r) => r.id),
    ),
  );
const registerOf = (h: string) => new FileArtifactRegister(artifactRegisterFile(controlDir(h)));

describe("the Artifact deletion register at a local tenant's opening", () => {
  it(
    "made at the first opening, empty",
    async () => {
      const h = await home();
      const file = artifactRegisterFile(controlDir(h));
      expect(existsSync(file)).toBe(false);
      await closed(await opened(h));
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ format: 1, tenants: {} });
    },
    T,
  );

  it(
    "the data directory put back from a backup: the Artifact deleted after it deleted again, told, and gone at the next opening",
    async () => {
      const h = await home();
      let t = await opened(h);
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
          a.query(
            `INSERT INTO ${APP_SCHEMA}.artifacts VALUES ($1, 'sl_AAAAAAAAAAAAAAAA', 1, 'u_x', $2, 'u_x', $2, 'ok')`,
            [X, NOW],
          ),
        ),
      );
      const dataDir = t.dataDir;
      await closed(t);
      // The backup: the data directory as it is now.
      const backup = `${dataDir}.backup-test`;
      await cp(dataDir, backup, { recursive: true });
      // X deleted after the backup.
      t = await opened(h);
      await t.store.write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, (a) =>
          a.query(`DELETE FROM ${APP_SCHEMA}.artifacts WHERE id = $1`, [X]),
        ),
      );
      await registerOf(h).put(t.tenant, { artifact: X, at: NOW, attempt: "a1", state: "deleted" });
      await closed(t);
      // The backup put back, unnoticed by the anchor.
      await rm(dataDir, { recursive: true, force: true });
      await cp(backup, dataDir, { recursive: true });
      const again: string[] = [];
      t = await opened(h, again);
      expect(again).toEqual([X]);
      expect(await artifactsIn(t)).toEqual([]);
      await closed(t);
      const then: string[] = [];
      t = await opened(h, then);
      expect(then).toEqual([]);
      expect(await artifactsIn(t)).toEqual([]);
    },
    T,
  );

  it(
    "after an import: re-deletion by the restore count, the intent made deleted, the count raised",
    async () => {
      // The export: another home's log.
      const source = await opened(await home());
      await issueConnection(source.store, localUserContext(source, { now: NOW }), {
        name: "desk",
        via: "token",
      });
      const lines: string[] = [];
      await source.store.read((tx) =>
        writeExport(tx, { exportedAt: NOW as never }, async (l) => {
          lines.push(l);
        }),
      );
      await closed(source);
      const h = await home();
      const t = await opened(h);
      await registerOf(h).put(t.tenant, { artifact: X, at: NOW, attempt: "a1", state: "intent" });
      const r = await importLocalTenant({
        backend,
        target: {
          tenant: t.tenant,
          store: t.store,
          anchor: t.anchor,
          dataDir: t.dataDir,
          close: async () => closed(t),
        },
        user: t.user,
        body: (async function* () {
          yield new TextEncoder().encode(lines.join(""));
        })(),
        now: NOW,
      });
      expect(r).toBeDefined();
      const after = await opened(h);
      expect((await after.store.read((tx) => readTail(tx)))?.seq).toBeGreaterThan(1);
      expect((await after.anchor.read(after.tenant)).restoreCount).toBe(1);
      expect(await registerOf(h).read(after.tenant)).toEqual({
        redeletedUpTo: 1,
        entries: [{ artifact: X, at: NOW, attempt: "a1", state: "deleted" }],
      });
    },
    T,
  );
});

describe("a local tenant's opening: the role restricted SQL keeps to", () => {
  it(
    "noted at the opening as the role current then; a role set on the connection since is refused (internal)",
    async () => {
      const t = await opened(await home());
      const now = await t.store.read((tx) => currentRole(tx));
      expect(sessionRoleOf(t.store)).toBe(now);
      const ctx = localUserContext(t, { now: NOW });
      expect((await sql(t.store, ctx, { sql: "SELECT 1 AS x" })).rows).toEqual([["1"]]);
      await t.store.write((tx) =>
        tx.query(
          "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'local_other_role') THEN CREATE ROLE local_other_role SUPERUSER; END IF; END $$",
        ),
      );
      // Left on the connection, past its transaction: what the check is there for.
      await t.store.write((tx) => tx.query("SET ROLE local_other_role"));
      try {
        await expect(sql(t.store, ctx, { sql: "SELECT 1 AS x" })).rejects.toMatchObject({
          code: "internal",
        });
      } finally {
        await t.store.write((tx) => tx.query("RESET ROLE"));
      }
    },
    T,
  );
});
