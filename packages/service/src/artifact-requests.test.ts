// The clean-up of the Artifacts' expired idempotency records (02-architecture §8 «Application-layer
// storage»; 12-artifacts/04-lifecycle §4), in local mode: the records past their window deleted,
// those still in it kept; on opening, before a close, and on its own; a failure told, never thrown.
// Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StorageBackend } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { APP_SCHEMA, DEFAULT_APP_ROLE, withAppStorage } from "./app-storage.ts";
import { cleanUpArtifactRequests } from "./artifact-requests.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import { closeLocalTenant, type LocalTenant, openLocalTenant } from "./local-tenant.ts";

const T = 120_000;
const NOW = "2026-12-14T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-artifact-requests-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
const home = join(root, "home");

let t: LocalTenant;
const open = async (now = NOW, onFailed?: (e: unknown) => void) => {
  const r = await openLocalTenant({
    home,
    backend,
    now: () => now,
    ...(onFailed !== undefined ? { onRequestsCleanupFailed: onFailed } : {}),
  });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
};

/** Puts records expiring at each instant given, keys `k0`, `k1`, …. */
const put = (expires: readonly string[]) =>
  t.store.write((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
      await a.query(`DELETE FROM ${APP_SCHEMA}.artifact_requests`);
      for (const [i, at] of expires.entries())
        await a.query(
          `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, $2, $3, $4, $5, 1, '1.0', NULL)`,
          [`u_${"1".repeat(26)}`, `r:k${i}`, "h", at, `ar_${"A".repeat(16)}`],
        );
    }),
  );
const left = () =>
  t.store.read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
      (
        await a.query<{ request_key: string }>(
          `SELECT request_key FROM ${APP_SCHEMA}.artifact_requests ORDER BY request_key`,
        )
      ).rows.map((r) => r.request_key),
    ),
  );

const BEFORE = "2026-12-14T08:59:59.999Z";
const AFTER = "2026-12-14T09:00:00.001Z";
/** Before any of them expire: an opening then deletes none. */
const EARLY = "2026-12-14T08:00:00.000Z";

beforeAll(async () => {
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  await open();
}, T);
afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("cleanUpArtifactRequests", () => {
  it(
    "deletes the records expired by now (at now included), keeps the rest, and says how many",
    async () => {
      await put([BEFORE, NOW, AFTER]);
      const failed: unknown[] = [];
      expect(
        await cleanUpArtifactRequests(t.store, DEFAULT_APP_ROLE, NOW, (e) => failed.push(e)),
      ).toBe(2);
      expect(await left()).toEqual(["r:k2"]);
      expect(failed).toEqual([]);
    },
    T,
  );

  it(
    "a failure is told and nothing is thrown",
    async () => {
      const failed: unknown[] = [];
      const broken = {
        write: async () => {
          throw Object.assign(new Error("PROBE"), { code: "connection_lost" });
        },
      };
      expect(
        await cleanUpArtifactRequests(broken, DEFAULT_APP_ROLE, NOW, (e) => failed.push(e)),
      ).toBeUndefined();
      expect(failed).toHaveLength(1);
      // A report that throws is not the clean-up's failure either.
      await expect(
        cleanUpArtifactRequests(broken, DEFAULT_APP_ROLE, NOW, () => {
          throw new Error("PROBE report");
        }),
      ).resolves.toBeUndefined();
    },
    T,
  );
});

describe("in local mode", () => {
  it(
    "before a close, when its storage opened",
    async () => {
      await put([BEFORE, AFTER]);
      await closeLocalTenant(t, NOW, {
        requests: { role: DEFAULT_APP_ROLE, onFailed: () => {} },
      });
      await open(EARLY);
      expect(await left()).toEqual(["r:k1"]);
      // Without `requests` (its storage did not open): a close does not touch them.
      await put([BEFORE, AFTER]);
      await closeLocalTenant(t, NOW);
      await open(EARLY);
      expect(await left()).toEqual(["r:k0", "r:k1"]);
    },
    T,
  );

  it(
    "first thing at the next start: what expired while the service was not running",
    async () => {
      await put([BEFORE, AFTER]);
      await closeLocalTenant(t, BEFORE);
      await open(NOW);
      expect(await left()).toEqual(["r:k1"]);
    },
    T,
  );
});
