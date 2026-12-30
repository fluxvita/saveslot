// The control plane store (docs/zh-CN/spec/02-architecture.md §5 «Control-plane storage»): what has to be found
// before a tenant's storage can be opened, so it is kept apart from that storage, out of the tenant's
// log and out of its export. Two implementations: the local mode's files (local-control-plane.ts)
// and the server mode's PostgreSQL database.
//
// What it says of a credential is for finding the tenant and the principal only. Who may do what is
// the tenant log's (`principals`: state, scopes, slot range), read on every request: a principal
// revoked in the log is refused though its token's hash is still here.

import type { AnchorStore, TenantRef, TenantStore } from "@fluxvita/saveslot-kernel";
import type { ArtifactRegister } from "./artifact-register.ts";

export type TenantId = `tn_${string}`;
export type UserId = `u_${string}`;
export type ConnectionId = `ci_${string}`;
export type PrincipalId = UserId | ConnectionId;

/** A tenant of the tenant directory, and where its storage is (§5 «The tenant directory», "Routing"). */
export interface TenantEntry {
  readonly id: TenantId;
  /** The user who owns it (v1: a tenant is a user's). */
  readonly owner: UserId;
  /** The name the owner filled in for themselves: given by `tenant` only, when there is one. */
  readonly ownerName?: string;
  readonly ref: TenantRef;
  /**
   * `creating` until its storage holds the genesis; only an `active` tenant serves. Under a whole
   * tenant's deletion (`deletion`), the state it had when the deletion started, which a withdrawal
   * goes back to: an `unconfirmed` deletion's tenant is treated as that state says.
   */
  readonly state: "creating" | "active";
  /**
   * A whole tenant's deletion in progress (server mode, 02-architecture §9 «Deleting a whole tenant (server mode)»);
   * absent when there is none.
   */
  readonly deletion?: TenantDeletion;
  /** The last deletion withdrawn, and when: kept after the withdrawal, replaced by the next one. */
  readonly withdrawn?: { readonly deletion: string; readonly at: string };
  /**
   * An import's staging database while there is one, and after the swap the database it replaced
   * until that is dropped (server mode; 02-architecture §5, §8).
   */
  readonly staging?: string;
  /**
   * The import holding the tenant (server mode, 02-architecture §5 `tenants`): written before the
   * import's first step under its holder lock, cleared last. Present and the lock held by another
   * session: the tenant is being imported into; present and the lock free: the import's process
   * ended, and the finder finishes it (§8).
   */
  readonly importHolder?: string;
}

/** Why a deletion was not carried out and waits to be confirmed (`unconfirmed`). */
export type UnconfirmedReason = "freeze_missing" | "database_missing" | "withdrawal_pending";

/**
 * Why a deletion waits at ① or ③ for something its next round alone does not bring (02-architecture
 * §9 «Deleting a whole tenant (server mode)»):
 * - `other_server`: the cell is on another server than the one recorded (by the deployment, for ①;
 *   on the directory row by ①, for ③);
 * - `identity_unreadable`: that one is recorded by its system identifier, which saveslot's role may
 *   not read now;
 * - `databases_unrecognized` (③, the former server declared gone): databases of the tenant's name are
 *   on the server the cell is on now, and are not known to be the ones this deletion is of.
 */
export type DeletionWaiting = "other_server" | "identity_unreadable" | "databases_unrecognized";

/**
 * What the operator's word that the server a deletion's databases were on is gone
 * (`--database-missing`) came to: `gone`, taken, none of them known to be elsewhere; `moved`, they
 * were found on the server the cell is on now, which ③ drops them on since.
 */
export type DeletionDeclared = "gone" | "moved";

/**
 * A whole tenant's deletion as its directory row records it (02-architecture §5 `tenants`):
 * `deleting` in its grace period, `purging` past the step that cannot be undone (both freeze the
 * tenant), `unconfirmed` when the freeze could not be confirmed and nothing was carried out (no
 * freeze).
 */
export interface TenantDeletion {
  readonly state: "deleting" | "purging" | "unconfirmed";
  /** The deletion's number: `td_` and 26 random characters. */
  readonly id: string;
  readonly startedAt: string;
  readonly dueAt: string;
  /** Started with no `meta` in the tenant's storage (a `creating` tenant, or `--database-missing`). */
  readonly noMeta: boolean;
  /** `unconfirmed` only. */
  readonly reason?: UnconfirmedReason;
  /** `purging` only: the server its databases were on at ①, told apart as `cellItem`. */
  readonly server?: string;
  /** `purging` only: the operator's word on the server ① recorded, once given. */
  readonly declared?: DeletionDeclared;
  /** Why ① or ③ waits, and not for its next round only. */
  readonly waiting?: DeletionWaiting;
}

/** Whether the tenant is frozen by a whole tenant's deletion: `deleting` or `purging`. */
export const isFrozen = (e: Pick<TenantEntry, "deletion"> | undefined): boolean =>
  e?.deletion !== undefined && e.deletion.state !== "unconfirmed";

/** What a token's hash stands for. The scopes and the slot range are not here: they are the log's. */
export interface CredentialEntry {
  readonly hash: string;
  readonly kind: "session" | "connection";
  readonly principal: PrincipalId;
  readonly tenant: TenantId;
  /** When the credential stops authenticating; none for credentials that do not expire. */
  readonly expiresAt?: string;
  /**
   * The authorization (an OAuth grant) the credential came from, when it came from one: signing
   * out of one grant leaves the principal's credentials of other grants.
   */
  readonly grant?: string;
}

/** The names a user filled in: the tenant's, and their own. */
export interface TenantNames {
  readonly name?: string;
  readonly userName?: string;
}

/** Reading and changing them, as the control plane has it. */
export interface TenantNaming {
  of(tenant: TenantId, user: UserId): Promise<TenantNames>;
  rename(
    tenant: TenantId,
    user: UserId,
    to: { readonly name?: string | null; readonly userName?: string | null },
  ): Promise<TenantNames>;
}

/** What the control plane does of its own with the index of Artifacts shared (./artifacts/share-index.ts). */
export interface ArtifactShareRows {
  /** The rows of an Artifact that was deleted, its link's too: its shares went with it. */
  dropArtifact(tenant: TenantId, artifact: string): Promise<void>;
  /** A new revision of an Artifact was saved: what is public of it is evaluated afresh. */
  revised(tenant: TenantId, artifact: string): Promise<void>;
  /** The public shares its Artifacts' links name, made since its last restore. */
  publicNamed(tenant: TenantId): Promise<readonly string[]>;
  /**
   * The rows of `tenant` compared with its shares and its Artifacts once more, those missed
   * deleted; and the public shares no link names, left by a publishing stopped half way, ended.
   */
  tidy(tenant: TenantId, store: Pick<TenantStore, "read" | "write">, role: string): Promise<void>;
}

export interface ControlPlane {
  /** The tenants' anchor store (§8): one per control plane, every tenant in it. */
  readonly anchors: AnchorStore;
  /**
   * The Artifact deletion register (12-artifacts/04-lifecycle §2), beside the anchor; absent where a
   * control plane keeps none (a test's).
   */
  readonly artifactRegister?: ArtifactRegister;
  /** The index of the Artifacts shared with other accounts; absent: the local mode. */
  readonly artifactShares?: ArtifactShareRows;
  /** The names a user fills in (04-contract section 17 `tenants.rename`); absent: the local mode. */
  readonly names?: TenantNaming;
  tenant(id: TenantId): Promise<TenantEntry | undefined>;
  /** The tenant a user owns. */
  tenantOf(owner: UserId): Promise<TenantEntry | undefined>;
  /**
   * The credential of a token's hash, expired ones included: whoever authenticates compares
   * `expiresAt` with its own clock and refuses an expired one.
   */
  credential(hash: string): Promise<CredentialEntry | undefined>;
  /**
   * Records a credential, durably, before it returns. Its hash is 64 lower-case hex digits; its
   * expiry, when it has one, a canonical instant (`toISOString`), so that comparing instants as
   * strings orders them; a hash already there is refused.
   */
  putCredential(entry: CredentialEntry): Promise<void>;
  /**
   * Forgets the tenant's credentials of these principals, durably; how many went. A principal's ID
   * can be in two tenants' logs (one imported from the other's export): the other tenant's are left.
   * With `kind`, only those of that kind (a password changed ends a user's sessions, not the
   * connections it issued). The local mode refuses `kind: "session"`: its one session is replaced,
   * never removed.
   */
  removeCredentials(
    tenant: TenantId,
    principals: ReadonlySet<PrincipalId>,
    opts?: { readonly kind?: "session" | "connection" },
  ): Promise<number>;
}

/**
 * The server mode's control plane: the tenant directory's states, which the service's flows write
 * (tenant creation, an import's swap). Each call is one transaction of the control database.
 */
export interface ServerControl extends ControlPlane {
  /** Registers a tenant as `creating`; the owner's tenant as it is when it has one (v1: one a user). */
  registerTenant(e: {
    readonly id: TenantId;
    readonly owner: UserId;
    readonly ref: TenantRef;
    /**
     * The owner's account, locked shared in the registration's transaction: not there, nothing is
     * registered (`no_account`). Absent: not checked (tests).
     */
    readonly account?: "local" | "external";
  }): Promise<TenantEntry>;
  /** Marks the tenant `active`; on an active tenant, nothing. */
  activateTenant(id: TenantId): Promise<void>;
  /** Records the database an import stages into; `null` forgets it. */
  setStaging(id: TenantId, database: string | null): Promise<void>;
  /**
   * Forgets the tenant's staging database only while the directory still names `database`, in one
   * statement: a drop forgets what it dropped and never a record written meanwhile.
   */
  forgetStaging(id: TenantId, database: string): Promise<void>;
  /**
   * In one transaction, the staging database becomes the tenant's database and the one it replaced
   * is recorded as the staging database, to be dropped (02-architecture §5, §8, import step ⑤);
   * refused when there is none.
   */
  swapInStaging(id: TenantId): Promise<void>;
  /**
   * Which control database connection is current: the same value at two moments means the lock
   * `server restore` takes alone was held, shared, throughout between them; undefined while there
   * is none. Absent: a control plane whose connection is never replaced.
   */
  connection?(): number | undefined;
}
