// A process that confirms a deletion on a local home and is killed between the tenant's committed
// transaction and the registry's update to `pending` (03-deletion «The deletion register: restoring a backup does not bring deletions back»:
// the registry `intent` first, then the tenant's transaction, then `pending`). Run by
// ../local-deletion-registry.test.ts as `node … <home> <source ID>`: it prints `ready` when the
// confirmation's transaction has committed and the registry's `pending` write is about to happen,
// then waits to be killed. Anything else it prints is the error that stopped it.

import {
  type AnchorStore,
  confirmDeletion,
  type DeletionEntry,
  previewDeletion,
} from "@fluxvita/saveslot-kernel";
import { testBackend } from "../../../test-backend/src/index.fixture.ts";
import { localUserContext, openLocalTenant } from "../local-tenant.ts";

const [home, source] = process.argv.slice(2) as [string, string];
const NOW = "2026-11-10T08:00:00.000Z";

try {
  const r = await openLocalTenant({ home, backend: testBackend(), now: () => NOW });
  if (!r.ok) throw new Error(`the tenant does not open: ${r.failure}`);
  const t = r.tenant;
  const putDeletion = async (
    tenant: Parameters<AnchorStore["putDeletion"]>[0],
    entry: DeletionEntry,
  ) => {
    if (entry.state !== "pending") return t.anchor.putDeletion(tenant, entry);
    // The tenant's transaction has committed: killed here, before the registry says pending.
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
  const { binding } = await previewDeletion(t.store, { sources: [source] });
  await confirmDeletion(t.store, anchor, localUserContext(t, { now: NOW }), {
    binding,
    handle: "dc_killed",
  });
  process.stdout.write("confirmed without being killed\n");
} catch (e) {
  process.stdout.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
