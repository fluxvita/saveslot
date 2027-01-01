// For `saveslot server tenant check-left` and `clear-left` (06-cli §4.1): whether deletions of earlier
// versions left blocks in a tenant, and the clearing of one tenant's. Positions, never content.

import {
  checkLeft,
  clearLeftInTenant,
  type LeftBlock,
  leftInTenant,
  type StorageBackend,
  type TenantRef,
} from "@fluxvita/saveslot-kernel";
import type { TenantId } from "./control-plane.ts";
import { type NotChecked, openedAlone } from "./derived-check.ts";
import type { ServerControlPlane } from "./server-control-plane.ts";

/** One tenant's, opened for it alone; of an error, only which kind it is. */
export const leftStandingOf = (
  backend: Pick<StorageBackend, "open">,
  ref: TenantRef,
  limitMs: number,
): Promise<"none" | "some" | NotChecked> =>
  openedAlone(backend, ref, (store) => checkLeft(store, { limitMs }));

/** What clearing one tenant's blocks came to. */
export type LeftCleared =
  | { readonly kind: "none" | "declined" | "changed" }
  | { readonly kind: "not_found" | "older_format" }
  | { readonly kind: "cleared"; readonly blocks: number };

/**
 * Clears the blocks left in `tenant`, once `confirm` has been shown the list and agreed to it. The
 * storage is not upgraded for this. Beside a running server: the tenant's write lock is its
 * database's.
 */
export async function clearTenantLeft(o: {
  readonly control: ServerControlPlane;
  readonly backend: Pick<StorageBackend, "open">;
  readonly tenant: TenantId;
  readonly now: () => string;
  readonly confirm: (left: readonly LeftBlock[]) => Promise<boolean>;
}): Promise<LeftCleared> {
  const entry = await o.control.tenant(o.tenant);
  if (entry === undefined || entry.state !== "active") return { kind: "not_found" };
  const store = await o.backend
    .open(entry.ref, { create: false, upgrade: false })
    .catch((e: unknown) => {
      if ((e as { code?: unknown } | null)?.code === "format_too_old") return undefined;
      throw e;
    });
  if (store === undefined) return { kind: "older_format" };
  try {
    const listed = await leftInTenant(store);
    if (listed.length === 0) return { kind: "none" };
    if (!(await o.confirm(listed))) return { kind: "declined" };
    const cleared = await clearLeftInTenant(store, o.control.anchors, {
      tenant: o.tenant,
      now: o.now() as Parameters<typeof clearLeftInTenant>[2]["now"],
      listed,
    });
    return cleared === undefined ? { kind: "changed" } : { kind: "cleared", blocks: listed.length };
  } finally {
    await store.close();
  }
}
