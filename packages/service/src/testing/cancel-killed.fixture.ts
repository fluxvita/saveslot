// A process that cancels a deletion on a local home and is killed between the tenant's committed
// transaction and the registry's update to `cancelled` (03-deletion «Cancelling a deletion and the grace period»: the tenant's
// transaction first, then the registry). Run by ../local-deletion-registry.test.ts as
// `node … <home> <deletion ID>`: it prints `ready` when the cancellation's transaction has
// committed and the registry's `cancelled` write is about to happen, then waits to be killed.
// Anything else it prints is the error that stopped it.

import { type AnchorStore, type DeletionEntry, resolve } from "@fluxvita/saveslot-kernel";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { localUserContext, openLocalTenant } from "../local-tenant.ts";

const [home, deletion] = process.argv.slice(2) as [string, string];
const NOW = "2026-11-10T09:00:00.000Z";

try {
  const r = await openLocalTenant({ home, backend: testBackend(), now: () => NOW });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  const t = r.tenant;
  const putDeletion = async (
    tenant: Parameters<AnchorStore["putDeletion"]>[0],
    entry: DeletionEntry,
  ) => {
    if (entry.state !== "cancelled") return t.anchor.putDeletion(tenant, entry);
    // The tenant's transaction has committed: killed here, before the registry says cancelled.
    process.stdout.write("ready\n");
    await new Promise(() => {});
  };
  const anchor = new Proxy(t.anchor, {
    get: (target, key) => {
      if (key === "putDeletion") return putDeletion;
      const v = Reflect.get(target, key, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as AnchorStore;
  await resolve(
    t.store,
    localUserContext(t, { now: NOW }),
    { id: deletion, decision: "cancel" },
    {
      anchor,
    },
  );
  process.stdout.write("cancelled without being killed\n");
} catch (e) {
  process.stdout.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
