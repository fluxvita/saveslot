// The connections a test writes as, registered as an operation needs its `actor` to be (09-event-format
// §5.3 «The actor was registered»): by the tenant's user, at the log's own last time, so that the
// test's clock stays where it was. Each is named by its ID. Source only; only tests and the evals import it.

import type { ConnectionId } from "@fluxvita/saveslot-contract-core";
import { readTail } from "../log/index.ts";
import type { TenantStore } from "../store/ports.ts";
import { createOpsContext } from "./context.ts";
import { issueConnection } from "./principals.ts";

export async function registerActors(store: TenantStore, ids: readonly string[]): Promise<void> {
  const { tenant, user, now } = await store.read(async (tx) => ({
    tenant: (await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'tenant_id'"))
      .rows[0]?.value,
    user: (
      await tx.query<{ id: string }>(
        "SELECT id FROM principals WHERE kind = 'user' AND state = 'active' ORDER BY registered_seq DESC LIMIT 1",
      )
    ).rows[0]?.id,
    now: (await readTail(tx))?.at,
  }));
  if (tenant === undefined || user === undefined || now === undefined)
    throw new Error("registerActors: no tenant yet");
  const ctx = createOpsContext({
    tenant,
    actor: user,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now,
    confirmation: null,
  });
  for (const id of ids)
    await issueConnection(store, ctx, { id: id as ConnectionId, name: id, via: "token" });
}
