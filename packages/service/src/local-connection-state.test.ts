// A revocation or a change of range advances the high-water mark when it commits
// (03-data-model/03-deletion.md «Connection state: a restore does not undo revocations and range changes», the general rule): a real
// copy of the local tenant's storage taken before it, swapped in after a process that never closed
// the tenant, is refused by the opening itself, and the anchor's connection state is left as the
// change wrote it. Fictional names.

import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changeConnectionSlots,
  issueConnection,
  revokeConnection,
  type StorageBackend,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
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
let homes = 0;

async function opened(home: string): Promise<LocalTenant> {
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  return r.tenant;
}

/**
 * A home whose tenant has a slot and the connection `laptop` seeing all of it; a copy of its
 * storage taken with the tenant closed; then `change` run on the tenant opened again, and the
 * tenant closed without advancing the high water (as a process that dies before the close does);
 * then the copy swapped in. What opening it answers, and the anchor's entry for `laptop`.
 */
async function changedThenSwapped(
  change: (t: LocalTenant, laptop: `ci_${string}`, slot: string) => Promise<unknown>,
) {
  const home = join(root, `h${++homes}`);
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const t = await opened(home);
  const ctx = () => localUserContext(t, { now: NOW });
  const { slot_id: slot } = (await schemaDraft(t.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "one row each",
          time: { type: "none" },
          fields: [{ name: "note", type: "text", description: "what" }],
        },
      ],
    },
  } as never)) as unknown as { slot_id: string };
  const laptop = (await issueConnection(t.store, ctx(), { name: "laptop", via: "token" })).id;
  await closeLocalTenant(t);
  const backup = join(root, `backup${homes}`);
  cpSync(t.dataDir, backup, { recursive: true });

  const live = await opened(home);
  await change(live, laptop, slot);
  await closeLocalTenant(live, NOW, { advanceHighWater: false });

  rmSync(live.dataDir, { recursive: true, force: true });
  cpSync(backup, live.dataDir, { recursive: true });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  const entry = (await live.anchor.read(live.tenant)).principals.find(
    (e) => e.principal === laptop,
  );
  return { r, entry, slot };
}

describe("a backup older than a connection's change, swapped in", () => {
  it(
    "is refused on opening after a revocation, though the process never closed the tenant",
    async () => {
      const { r, entry } = await changedThenSwapped((t, laptop) =>
        revokeConnection(t.store, t.anchor, localUserContext(t, { now: NOW }), { id: laptop }),
      );
      expect(r).toEqual({ ok: false, failure: "log_behind_high_water" });
      // The opening's correction, which would read `laptop` as active in the copy, never ran.
      expect(entry?.state).toBe("revoked");
    },
    T,
  );

  it(
    "is refused on opening after a change of range, though the process never closed the tenant",
    async () => {
      const { r, entry, slot } = await changedThenSwapped((t, laptop, s) =>
        changeConnectionSlots(t.store, t.anchor, localUserContext(t, { now: NOW }), {
          id: laptop,
          slots: [s as never],
        }),
      );
      expect(r).toEqual({ ok: false, failure: "log_behind_high_water" });
      // The correction, which would widen `laptop` back to all as in the copy, never ran.
      expect(entry).toMatchObject({ state: "active", slots: [slot] });
    },
    T,
  );
});
