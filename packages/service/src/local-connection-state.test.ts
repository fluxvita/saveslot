// A revocation advances the high-water mark when it commits (03-data-model/03-deletion.md
// «连接状态：恢复备份不让吊销与范围变化失效», the general rule): a real copy of the local tenant's
// storage taken before it, swapped in after a process that never closed the tenant, is refused by
// the opening itself, and the anchor's connection state is left as the revocation wrote it.
// Fictional names.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { issueConnection, revokeConnection, type StorageBackend } from "@fluxvita/saveslot-kernel";
import { afterAll, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";

const T = 120_000;
const NOW = "2026-11-10T08:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-local-connection-state-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);
const backend: StorageBackend = testBackend();
// The home's lock is the daemon's; no process here runs on this home.
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

async function opened(home: string): Promise<LocalTenant> {
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  return r.tenant;
}

describe("a backup older than a revocation, swapped in", () => {
  it(
    "is refused on opening, though the process that revoked never closed the tenant",
    async () => {
      const home = join(root, "home");
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const t = await opened(home);
      const ctx = () => localUserContext(t, { now: NOW });
      const phone = (await issueConnection(t.store, ctx(), { name: "phone", via: "token" })).id;
      await closeLocalTenant(t);
      // The backup: a copy of the closed tenant's storage.
      const backup = join(root, "backup");
      cpSync(t.dataDir, backup, { recursive: true });

      // `phone` revoked; the process dies before the tenant's close, which would advance the high
      // water too.
      const live = await opened(home);
      await revokeConnection(live.store, live.anchor, localUserContext(live, { now: NOW }), {
        id: phone,
      });
      await closeLocalTenant(live, NOW, { advanceHighWater: false });

      // The backup swapped in.
      rmSync(live.dataDir, { recursive: true, force: true });
      cpSync(backup, live.dataDir, { recursive: true });
      const r = await openLocalTenant({ home, backend, now: () => NOW });
      expect(r).toEqual({ ok: false, failure: "log_behind_high_water" });
      // The opening's correction, which would read `phone` as active in the copy, never ran.
      const { principals } = await live.anchor.read(live.tenant);
      expect(principals.find((e) => e.principal === phone)?.state).toBe("revoked");
    },
    T,
  );
});
