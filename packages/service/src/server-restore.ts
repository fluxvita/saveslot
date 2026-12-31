// A server-mode tenant restored from a backup (docs/zh-CN/spec/02-architecture.md §8 «After restoring a backup, a snapshot or an archived cold tenant, the restore process must be run»; 06-cli.md §4.1 `saveslot server restore`): after the deployer has put
// a tenant's database back from a backup, and before the tenant serves, the kernel's restore flow
// runs on it with the control plane's anchor store. The control database is not put back: its
// connection state, deletion registry and high water mark are what the flow goes by. After the
// connection state is put back, every connection the anchor has revoked gets the control plane's
// clean-up of a revocation again (its OAuth grants' refresh tokens dropped): usually done long
// ago, as the control database was not restored; done whatever the flow appended, so a re-entry
// after a crash does it too.
//
// The deletion registry is then made up in the log by the kernel (confirmations, withdrawals and
// tombstones the restored log lacks appended; 03-deletion «In the restore procedure the register is authoritative and fills in the log»), a
// whole slot's deletion as its own rows say. A restore stopped half way is taken up where it stopped by running
// it again (the anchor's marker); run on a tenant whose restore has finished, it is another restore
// (a new `tenant.restored`, the restore count raised once more).

import {
  type AnchorStore,
  META_KEYS,
  RestoreError,
  type RestoreResult,
  restoreTenant,
  type StorageBackend,
} from "@fluxvita/saveslot-kernel";
import {
  type AppStorageOpened,
  AppStorageUnavailable,
  DEFAULT_APP_ROLE,
  moveToTell,
  openAppStorageOf,
} from "./app-storage.ts";
import { settleArtifactRegister } from "./artifact-settle.ts";
import { isFrozen, type TenantId } from "./control-plane.ts";
import type { RevokedOAuth } from "./server-connections.ts";
import type { ServerControlPlane } from "./server-control-plane.ts";

/** The kernel's refusals of the flow, for the entry package, which does not depend on the kernel. */
export {
  ConnectionStateError,
  RestoreError,
  type RestoreErrorCode,
} from "@fluxvita/saveslot-kernel";

/** Why a tenant cannot be restored here, before the kernel is asked. */
export class ServerRestoreError extends Error {
  override readonly name = "ServerRestoreError";
  /**
   * `tenant_deleted`: a whole tenant's deletion deleted it (`deleted_tenants`); `tenant_deleting`:
   * one is in progress (`deleting`, `purging`). A backup put back does not bring it back
   * (02-architecture §9 «Deleting a whole tenant (server mode)»).
   */
  readonly code:
    | "unknown_tenant"
    | "tenant_not_active"
    | "database_locale"
    | "tenant_deleted"
    | "tenant_deleting";
  /** With `database_locale`: the tenant's database, put back without the encoding and locale. */
  readonly database?: string;
  /**
   * With `database_locale`: an earlier run's restore is in progress on the tenant (its marker is
   * set), or whether one is could not be read. The others are refused before a restore can begin.
   */
  readonly restoreBegun: boolean;
  constructor(
    code: ServerRestoreError["code"],
    message: string,
    database?: string,
    restoreBegun = false,
  ) {
    super(message);
    this.code = code;
    if (database !== undefined) this.database = database;
    this.restoreBegun = restoreBegun;
  }
}

/**
 * `inner` as the restore flow is given it: `endRestore` first runs `clear` (the tenant's storage
 * cleared of a deletion's freeze its backup brought back, 02-architecture §8), then `inner`'s own;
 * every other member is `inner`'s, bound to it. A proxy, not a copy: the control plane's anchor
 * store is a class instance, whose methods a spread would not carry, and a member the port gains
 * later is carried as it is.
 */
export function clearingFreezeAtEnd(inner: AnchorStore, clear: () => Promise<void>): AnchorStore {
  return new Proxy(inner, {
    get(t, k) {
      if (k === "endRestore") {
        return async (...a: Parameters<AnchorStore["endRestore"]>) => {
          await clear();
          return t.endRestore(...a);
        };
      }
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

/**
 * Runs the restore flow on `tenant`'s storage, opened through `backend`, closed after. Throws
 * `ServerRestoreError` for a tenant the directory does not have or has not finished, and the
 * kernel's `RestoreError` as it gives it, also for a database that is missing or empty.
 */
/** The Artifacts after a restore: those that came back (ID and revision), and how many were deleted again. */
export interface RestoredArtifacts {
  readonly cameBack: readonly { readonly id: string; readonly rev: number }[];
  readonly redeleted: number;
  /**
   * The application-layer storage could not be opened (why): nothing settled now; the opening that
   * can open it settles the register (12-artifacts/04-lifecycle §2).
   */
  readonly unsettled?: AppStorageUnavailable["reason"];
}

export async function restoreTenantFromBackup(o: {
  readonly control: ServerControlPlane;
  readonly backend: StorageBackend;
  readonly tenant: TenantId;
  readonly now: string;
  /** The OAuth tables; absent when the control database has none (no grant to clean up). */
  readonly oauth?: RevokedOAuth;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`); `DEFAULT_APP_ROLE` when absent. */
  readonly appRole?: string;
  /**
   * The tenant's application-layer storage moved to its role here, or not moved and why
   * (02-architecture §9 `app_storage_layer`): a move done here is not done again at the next
   * opening, so this is where it is told.
   */
  readonly onAppStorage?: (opened: AppStorageOpened) => void;
  /** Deletions some of whose register positions the check passed over (`restoreTenant`). */
  readonly onPositionsPassedOver?: Parameters<typeof restoreTenant>[0]["onPositionsPassedOver"];
  /** As in `restoreTenant`. */
  readonly onPositionsLeftOut?: Parameters<typeof restoreTenant>[0]["onPositionsLeftOut"];
  readonly onRowsSettledAgain?: Parameters<typeof restoreTenant>[0]["onRowsSettledAgain"];
  readonly onDerivedBehind?: Parameters<typeof restoreTenant>[0]["onDerivedBehind"];
  /** How the storage is opened: `openAppStorageOf` (tests give their own). */
  readonly openApp?: typeof openAppStorageOf;
}): Promise<RestoreResult & { readonly artifacts: RestoredArtifacts }> {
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
  // A database put back without UTF8 and the builtin locale a tenant's is made with (a backup
  // restored into a database made by hand): refused, naming it, nothing done (02-architecture §8).
  const store = await o.backend.open(entry.ref, { create: false }).catch(async (e: unknown) => {
    const code = (e as { code?: unknown }).code;
    if ((code === "bad_collation" || code === "bad_encoding") && "database" in entry.ref) {
      throw new ServerRestoreError(
        "database_locale",
        "the tenant's database does not have the encoding and locale a tenant's is made with",
        entry.ref.database,
        // Not read: its error goes out instead, since what to say here is not known, and the restore
        // could not go on without the anchor either.
        (await o.control.anchors.read(o.tenant)).restoreInProgress !== undefined,
      );
    }
    // No database there, or an empty one, where the backend tells so itself: the flow's own refusal
    // of a database with no log, and before it, as in the flow, that of an import in progress.
    if (code === "store_not_found") {
      const at = await o.control.anchors.read(o.tenant);
      const refusal =
        at.importInProgress !== undefined
          ? new RestoreError("import_in_progress", "an import is in progress; it re-enters first")
          : new RestoreError("log_empty", "the tenant's database is missing or empty");
      refusal.beforeWriting = at.restoreInProgress === undefined;
      throw refusal;
    }
    throw e;
  });
  try {
    // A deletion's freeze the backup brought back is cleared before the restore's marker is: the
    // row is active or unconfirmed, so it stands for no deletion in progress (§8).
    const anchor = clearingFreezeAtEnd(o.control.anchors, () =>
      store
        .write((tx) => tx.query("DELETE FROM meta WHERE key = $1", [META_KEYS.deletionFreeze]))
        .then(() => {}),
    );
    const restored = await restoreTenant({
      store,
      anchor,
      tenant: o.tenant,
      now: o.now as Parameters<typeof restoreTenant>[0]["now"],
      ...(o.onPositionsPassedOver === undefined
        ? {}
        : { onPositionsPassedOver: o.onPositionsPassedOver }),
      ...(o.onPositionsLeftOut === undefined ? {} : { onPositionsLeftOut: o.onPositionsLeftOut }),
      ...(o.onRowsSettledAgain === undefined ? {} : { onRowsSettledAgain: o.onRowsSettledAgain }),
      ...(o.onDerivedBehind === undefined ? {} : { onDerivedBehind: o.onDerivedBehind }),
      revokedCleanup: async (connections) => {
        for (const c of connections) await o.oauth?.dropRefreshTokens(o.tenant, c as never);
      },
    });
    // Then the Artifacts deleted after the backup, deleted again by the register, before the
    // output is given (12-artifacts/04-lifecycle §2): the output lists only those that came back.
    const role = o.appRole ?? DEFAULT_APP_ROLE;
    // A transient failure tried once more; one that recurs, or any other, leaves it unsettled.
    const app = await (o.openApp ?? openAppStorageOf)(store, { mode: "server", role });
    if (app instanceof AppStorageUnavailable)
      return { ...restored, artifacts: { cameBack: [], redeleted: 0, unsettled: app.reason } };
    if (moveToTell(app)) o.onAppStorage?.(app);
    const settled = await settleArtifactRegister({
      store,
      register: o.control.artifactRegister,
      tenant: o.tenant,
      restoreCount: (await o.control.anchors.read(o.tenant)).restoreCount,
      role,
    });
    const artifacts: RestoredArtifacts =
      settled.kind === "redeleted"
        ? {
            // The operator's output: IDs and revisions, never titles (user text).
            cameBack: settled.cameBack.map(({ id, rev }) => ({ id, rev })),
            redeleted: settled.redeleted,
          }
        : { cameBack: [], redeleted: 0 };
    return { ...restored, artifacts };
  } finally {
    await store.close();
  }
}
