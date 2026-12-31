// A slot of one base table and a stored derived table with one row, for a test that has a tenant's
// storage and not the kernel's operations. Fictional data.

import { createOpsContext, schemaDraft, type TenantStore, write } from "@fluxvita/saveslot-kernel";

/** Made in `store`, by the tenant's own user. */
export async function writeSlotWithDerived(
  store: TenantStore,
  tenant: string,
  user: string,
): Promise<void> {
  const ctx = () =>
    createOpsContext({
      tenant: tenant,
      actor: user,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: new Date().toISOString(),
      confirmation: null,
    });
  await schemaDraft(store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: null,
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget",
          time: { type: "none" },
          fields: [{ name: "owner", type: "text", description: "whose" }],
        },
        {
          name: "tally",
          kind: "derived",
          description: "how many",
          rule: {
            sql: "SELECT owner, count(*) AS n FROM budget GROUP BY owner",
            time_dependency: "none",
          },
          fields: ["owner", "n"].map((name) => ({ name, description: name })),
        },
      ],
    },
  } as never);
  await write(store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "we said ann" }],
    idempotency_key: "k-1",
    ops: [{ table: "budget", intent: "insert", set: { owner: "secretann" } }],
  } as never);
}
