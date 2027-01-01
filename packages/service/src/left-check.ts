// For `saveslot server tenant check-left` and `clear-left` (06-cli §4.1): whether deletions of earlier
// versions left blocks in a tenant, and the clearing of one tenant's. Positions, never content.

import {
  checkLeft,
  clearLeftInTenant,
  type LeftBlock,
  leftInTenant,
  openTenant,
  reconcileDeletionRegistry,
  type StorageBackend,
  type TenantRef,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { isFrozen, type TenantId } from "./control-plane.ts";
import { type NotChecked, openedAlone } from "./derived-check.ts";
import type { ServerControlPlane } from "./server-control-plane.ts";
import { logEndOf } from "./tenant-pool.ts";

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
  /** The server would not open the tenant to serve it, and why: nothing may be written to it. */
  | { readonly kind: "not_served"; readonly why: string }
  | { readonly kind: "cleared"; readonly blocks: number };

/**
 * Why the server would not serve the tenant were it opened now, as its opening decides it
 * (02-architecture §4 `openTenant` steps 1–4); undefined when it would. Written to all the same, a
 * log behind the high water mark would reach it, and what it lost would go unnoticed.
 */
async function notServed(
  control: ServerControlPlane,
  tenant: TenantId,
  store: TenantStore,
): Promise<string | undefined> {
  const entry = await control.tenant(tenant);
  if (entry === undefined || entry.state !== "active" || isFrozen(entry)) return "tenant_deleting";
  if (entry.importHolder !== undefined) return "import_in_progress";
  const a = await control.anchors.read(tenant);
  const decision = await openTenant({
    importInProgress: a.importInProgress,
    restoreInProgress: a.restoreInProgress,
    // Read after the anchor, as in the opening: the mark may advance meanwhile.
    logEnd: (await logEndOf(store)) as Parameters<typeof openTenant>[0]["logEnd"],
    highWater: a.highWater,
  });
  if (decision.kind !== "serve")
    return decision.kind === "not_implemented" ? decision.what : "import_in_progress";
  const registry = await reconcileDeletionRegistry({ store, anchor: control.anchors, tenant });
  return registry.kind === "log_behind_registry" ? "log_behind_deletion_registry" : undefined;
}

/**
 * Clears the blocks left in `tenant`, once `confirm` has been shown the list and agreed to it. The
 * storage is not upgraded for this, and nothing is written to a tenant the server would not serve:
 * asked before the list is shown, and again once agreed to. Beside a running server: the tenant's write lock is its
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
    const before = await notServed(o.control, o.tenant, store);
    if (before !== undefined) return { kind: "not_served", why: before };
    const listed = await leftInTenant(store);
    if (listed.length === 0) return { kind: "none" };
    if (!(await o.confirm(listed))) return { kind: "declined" };
    const since = await notServed(o.control, o.tenant, store);
    if (since !== undefined) return { kind: "not_served", why: since };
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
