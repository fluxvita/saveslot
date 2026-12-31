// Whether a tenant's stored derived tables are what their rules give, for an operator counting the
// tenants where they are not (06-cli §4.1 `saveslot server tenant check-derived`): the answer alone,
// no name, no key, no value. What `log.verify` finds of them one by one (./wrong-partitions.ts).

import { visibleSlots } from "../read/slots.ts";
import { loadRsql } from "../rules/index.ts";
import type { TenantStore, Tx } from "../store/ports.ts";
import { within } from "./within.ts";
import { wrongPartitions } from "./wrong-partitions.ts";

/**
 * `behind`: at least one partition is not what its rule gives. `not_checked`: none found so, and a
 * rule fails on the data, or it took longer than allowed.
 */
export type DerivedStanding = "right" | "behind" | "not_checked";

/** Reads only, in one transaction, for at most `limitMs` where the store enforces it (PostgreSQL). */
export async function checkDerived(
  store: TenantStore,
  o: { readonly limitMs: number },
): Promise<DerivedStanding> {
  await loadRsql();
  const late = new Error("the check of the derived tables took too long");
  try {
    return await store.read(async (tx) => {
      // Reads alone go through it: what it has of a write transaction is not called.
      const part = within(tx as Tx, o.limitMs, late);
      let failed = false;
      for (const slot of await visibleSlots(part, { kind: "all" })) {
        const { wrong, unchecked } = await wrongPartitions(part, slot.compiled);
        if (wrong.length > 0) return "behind";
        if (unchecked.length > 0) failed = true;
      }
      return failed ? "not_checked" : "right";
    });
  } catch (e) {
    if (e === late) return "not_checked";
    throw e;
  }
}
