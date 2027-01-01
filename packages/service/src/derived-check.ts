// For `saveslot server tenant check-derived` (06-cli §4.1): the active tenants in turn, and whether a
// stored derived table of one is not what its rule gives. No name, key or value of a tenant's.

import {
  checkDerived,
  type DerivedStanding,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import type { TenantId } from "./control-plane.ts";
import { type ControlDb, TENANT_COLUMNS, type TenantRow } from "./server-control-plane.ts";

/** Why a tenant was not checked. */
export type NotChecked =
  | Exclude<DerivedStanding, "right" | "behind">
  /** Its storage is of a format older than this version's, and is not upgraded for this. */
  | "older_format"
  /** Its storage could not be opened. */
  | "not_opened"
  /** Anything else that went wrong while it was read. */
  | "failed";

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

/** One tenant's, opened for it alone; of an error, only which kind it is. */
export const derivedStandingOf = (
  backend: Pick<StorageBackend, "open">,
  ref: TenantRef,
  limitMs: number,
): Promise<"right" | "behind" | NotChecked> =>
  openedAlone(backend, ref, (store) => checkDerived(store, { limitMs }));

/** `check` on one tenant's storage, opened for it alone and not upgraded. */
export async function openedAlone<R>(
  backend: Pick<StorageBackend, "open">,
  ref: TenantRef,
  check: (store: TenantStore) => Promise<R>,
): Promise<R | "older_format" | "not_opened" | "failed"> {
  let store: TenantStore;
  try {
    store = await backend.open(ref, { lockWaitMs: LOCK_WAIT_MS, upgrade: false });
  } catch (e) {
    return (e as { code?: unknown } | null)?.code === "format_too_old"
      ? "older_format"
      : "not_opened";
  }
  try {
    return await check(store);
  } catch {
    return "failed";
  } finally {
    await store.close().catch(() => {});
  }
}
