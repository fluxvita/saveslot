// For `saveslot server tenant check-derived` (06-cli §4.1): the active tenants in turn, and whether a
// stored derived table of one is not what its rule gives. No name, key or value of a tenant's.

import {
  checkDerived,
  type DerivedStanding,
  STORAGE_FORMAT_VERSION,
  type StorageBackend,
  type TenantRef,
} from "@fluxvita/saveslot-kernel";
import type { TenantId } from "./control-plane.ts";
import { type ControlDb, TENANT_COLUMNS, type TenantRow } from "./server-control-plane.ts";

export { type DerivedStanding, STORAGE_FORMAT_VERSION };

/** The active tenants after `after` (none: from the first), by ID: at most `limit` of them. */
export async function activeTenantsAfter(
  db: Pick<ControlDb, "read">,
  after: string | undefined,
  limit: number,
): Promise<readonly { readonly id: TenantId; readonly ref: TenantRef }[]> {
  const r = await db.read((tx) =>
    tx.query<TenantRow>(
      `SELECT ${TENANT_COLUMNS} FROM tenants WHERE state = 'active' AND id COLLATE "C" > $1
         ORDER BY id COLLATE "C" LIMIT $2`,
      [after ?? "", limit],
    ),
  );
  return r.rows.map((x) => ({
    id: x.id as TenantId,
    ref: { kind: "postgres", cell: x.cell, database: x.database },
  }));
}

/** How long a tenant's opening waits for a lock another connection holds. */
const LOCK_WAIT_MS = 5_000;

/** One tenant's, opened for it alone. Whatever keeps it from being checked is not said. */
export async function derivedStandingOf(
  backend: Pick<StorageBackend, "open">,
  ref: TenantRef,
  limitMs: number,
): Promise<DerivedStanding> {
  try {
    const store = await backend.open(ref, { lockWaitMs: LOCK_WAIT_MS });
    try {
      return await checkDerived(store, { limitMs });
    } finally {
      await store.close();
    }
  } catch {
    return "not_checked";
  }
}
