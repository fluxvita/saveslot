// A server-mode tenant restored from a backup (docs/zh-CN/spec/02-architecture.md §8 «恢复备份、快照、
// 冷租户归档之后必须走恢复流程»; 06-cli.md §4.1 `saveslot server restore`): after the deployer has put
// a tenant's database back from a backup, and before the tenant serves, the kernel's restore flow
// runs on it with the control plane's anchor store. The control database is not put back: its
// deletion registry and high water mark are what the flow goes by.
//
// The deletions the registry holds and the restored log lacks are not made up yet: a tenant with
// entries in its registry is refused by the kernel before anything changes
// (`deletion_backfill_not_implemented`), never restored over. A restore stopped half way is taken
// up where it stopped by running it again (the anchor's marker); run on a tenant whose restore has
// finished, it is another restore (a new `tenant.restored`, the restore count raised once more).

import {
  type AnchorStore,
  META_KEYS,
  type RestoreResult,
  restoreTenant,
  type StorageBackend,
} from "@fluxvita/saveslot-kernel";
import { isFrozen, type TenantId } from "./control-plane.ts";
import type { ServerControlPlane } from "./server-control-plane.ts";

/** The kernel's refusals of the flow, for the entry package, which does not depend on the kernel. */
export { RestoreError, type RestoreErrorCode } from "@fluxvita/saveslot-kernel";

/** Why a tenant cannot be restored here, before the kernel is asked. */
export class ServerRestoreError extends Error {
  override readonly name = "ServerRestoreError";
  /**
   * `tenant_deleted`: a whole tenant's deletion deleted it (`deleted_tenants`); `tenant_deleting`:
   * one is in progress (`deleting`, `purging`). A backup put back does not bring it back
   * (02-architecture §9 «删除整个租户（服务器模式）»).
   */
  readonly code: "unknown_tenant" | "tenant_not_active" | "tenant_deleted" | "tenant_deleting";
  constructor(code: ServerRestoreError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Runs the restore flow on `tenant`'s storage, opened through `backend`, closed after. Throws
 * `ServerRestoreError` for a tenant the directory does not have or has not finished, and the
 * kernel's `RestoreError` as it gives it.
 */
export async function restoreTenantFromBackup(o: {
  readonly control: ServerControlPlane;
  readonly backend: StorageBackend;
  readonly tenant: TenantId;
  readonly now: string;
}): Promise<RestoreResult> {
  const entry = await o.control.tenant(o.tenant);
  if (entry === undefined) {
    if (await o.control.wasDeleted(o.tenant)) {
      throw new ServerRestoreError("tenant_deleted", "the tenant was deleted");
    }
    throw new ServerRestoreError("unknown_tenant", "the tenant directory has no such tenant");
  }
  if (isFrozen(entry)) {
    throw new ServerRestoreError("tenant_deleting", "the tenant is being deleted");
  }
  if (entry.state !== "active") {
    throw new ServerRestoreError("tenant_not_active", "the tenant's creation has not finished");
  }
  const store = await o.backend.open(entry.ref, { create: false });
  try {
    // A deletion's freeze the backup brought back is cleared before the restore's marker is: the
    // row is active or unconfirmed, so it stands for no deletion in progress (§8).
    const inner = o.control.anchors;
    const anchor: AnchorStore = {
      read: (t) => inner.read(t),
      putDeletion: (t, e) => inner.putDeletion(t, e),
      removeDeletion: (t, d) => inner.removeDeletion(t, d),
      advanceHighWater: (t, seq) => inner.advanceHighWater(t, seq),
      beginRestore: (t, r) => inner.beginRestore(t, r),
      endRestore: async (t, r, highWater) => {
        await store.write((tx) =>
          tx.query("DELETE FROM meta WHERE key = $1", [META_KEYS.deletionFreeze]),
        );
        return inner.endRestore(t, r, highWater);
      },
      beginImport: (t, i) => inner.beginImport(t, i),
      endImport: (t, i, r) => inner.endImport(t, i, r),
      abortImport: (t, i) => inner.abortImport(t, i),
    };
    return await restoreTenant({
      store,
      anchor,
      tenant: o.tenant,
      now: o.now as Parameters<typeof restoreTenant>[0]["now"],
    });
  } finally {
    await store.close();
  }
}
