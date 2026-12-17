// The local service's hourly clean-up of expired Artifact idempotency records (02-architecture §8
// «Application-layer storage»), its interval shortened: a record past its window goes while the
// service runs, one still in its window stays. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  APP_SCHEMA,
  DEFAULT_APP_ROLE,
  initLocalHome,
  withAppStorage,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-requests-cleanup-"));
const home = join(root, "home");
let service: RunningService;

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  service = await runService({
    home,
    version: "t",
    signals: false,
    log: () => {},
    requestsCleanupMs: 100,
  });
  expect(service.state).toBe("ready");
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

const store = () => {
  const t = service.tenant;
  if (t === undefined) throw new Error("no tenant open");
  return t.store;
};
const keys = () =>
  store().read((tx) =>
    withAppStorage(tx, DEFAULT_APP_ROLE, async (a) =>
      (
        await a.query<{ request_key: string }>(
          `SELECT request_key FROM ${APP_SCHEMA}.artifact_requests ORDER BY request_key`,
        )
      ).rows.map((r) => r.request_key),
    ),
  );

describe("the local service's clean-up timer", () => {
  it(
    "deletes a record past its window while the service runs, and keeps one still in it",
    async () => {
      await store().write((tx) =>
        withAppStorage(tx, DEFAULT_APP_ROLE, async (a) => {
          for (const [key, at] of [
            ["r:expired", "2000-01-01T00:00:00.000Z"],
            ["r:live", "2999-01-01T00:00:00.000Z"],
          ] as const)
            await a.query(
              `INSERT INTO ${APP_SCHEMA}.artifact_requests VALUES ($1, $2, 'h', $3, $4, 1, '1.0', NULL)`,
              [`u_${"1".repeat(26)}`, key, at, `ar_${"A".repeat(16)}`],
            );
        }),
      );
      for (let i = 0; i < 100 && (await keys()).includes("r:expired"); i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(await keys()).toEqual(["r:live"]);
    },
    T,
  );
});
