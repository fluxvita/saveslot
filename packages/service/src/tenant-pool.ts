// The server mode's open tenants, in one process (docs/zh-CN/spec/02-architecture.md §5, §7 process
// model, §8): a tenant's storage is opened when a request first needs it, through the control
// plane's routing, and kept open while it is used; closed when it has gone unused for a while,
// after its buffered reads are written and its high water moved up to the log's end (§8).
//
// A storage format upgrade that fails on opening (`upgrade_failed`: a statement of the step, or its
// proof) is remembered by tenant, with the storage it failed on, in this process only (§8 «The upgrade mechanism»,
// its failures): until the back-off (`nextRetryDelay`) has passed, a use of that tenant is refused
// with the same error, before it takes a place and without opening the storage, and the first refused
// in each wait is told (`onUpgradeBackoff`). Then the next use opens it again, and with it the step;
// opened, the tenant is forgotten. Forgotten too when the directory names another storage for the
// tenant (an import's swap, a rebuild into a new database): that one has not failed. A clock set
// back before the failure ends the wait, so that it never outlasts the back-off. Any other failure
// of an opening is not remembered.
//
// A tenant is lent, never handed over: `use` runs a function with the open tenant and does not close
// it meanwhile. `exclusive` waits for the uses in progress, holds new ones back, closes the tenant
// and runs its function (an import's swap, a restore); the next use opens it again, reading its
// entry from the control plane afresh. Only an `active` tenant opens; one `creating` does not serve
// and is not kept. One process: no affinity across processes (v1).
//
// Opening checks what the local mode's opening checks (`openLocalTenant`): the anchor and the log's
// end, and the kernel's `openTenant`; a tenant that does not serve is closed again and not kept.
//
// Closing is never thrown at anyone: a use waiting for a close gets its own outcome, not the close's.
// What goes wrong is reported (`onCloseFailure`): the reads not written and the high water not moved
// are best-effort (§7, §8) and the storage closes anyway; a storage that did not close is kept, and
// closed again before the tenant is opened anew, by the next use, exclusive or closeAll. While it
// stays open, those are refused with `close_failed`: on PGlite a second opening would meet its lock.
//
// An import or a restore holds its tenant with `exclusive` and `refuse`: from taking the gate to its
// end, uses are refused at once with that code (`importing`, `restoring`) rather than queued, and
// another exclusive with `busy`, which names the holder. These are this process's gate; `import_in_progress` and
// `restore_in_progress` are the anchor's markers, which any opening sees (§8).
//
// Across processes (the server mode, `holders`), an import holds its tenant by a lock on a control
// database connection of its own and a mark in the directory (./import-holders.ts). A use that
// reads the mark is refused (`importing`) while another session holds the lock; when none does, the
// import's process ended, and the use takes the lock, finishes the import under `exclusive` by the
// re-entry rules below, lifts the seal ④ wrote, clears the mark last, and goes on.
//
// An opening that would take up the anchor's import marker or lift a seal takes the holder lock
// first, and reads the row again under it: an import that began after the row was read may be the
// one it would roll back. With neither, it changes nothing and takes no lock. A write refused as
// sealed while the row names no holder marks the open tenant to be opened again by the next use,
// which lifts that seal (02-architecture §8 «The hold across processes»).
//
// Opening takes up an import a crash left (§8 «Re-entry»), as the kernel's `openTenant` decides it: with
// the anchor's import marker, the import's event in the log says it was swapped in, and the import
// is finished (`finishImport`); without it, the staging database is discarded and the marker cleared
// (`abortImportOnOpen`); then the decision is taken again. Once finished, the staging database the
// directory names is the one the swap replaced, and is discarded as one with no marker (below). Discarding is the host's
// (`discardStaging`); when it fails with the marker there, this opening is refused with
// `staging_not_discarded`, not kept, and the next use tries again.
//
// A staging database with no marker is discarded on every opening. That is safe because the server
// mode's import takes the tenant with `exclusive(..., { refuse: "importing" })` before it makes the
// staging database and holds it through ⑥, the swap included: while an import is under way nothing
// in this process opens the tenant; and across processes the import's holder mark (`holders`,
// below) is looked at before opening, an opening seeing it refused, so
// one seen on opening was left by a crash before ④, or is the database a swap replaced (⑤ records it
// there) that a crash or a failed drop left, or is a refused import's staging database (dropped after
// the refusal's answer, recorded until then). One whose drop is still under way is left to that drop
// by the server's `discardStaging` (`inFlight: "leave"`), so the opening does not wait for it.
// Without the marker the tenant's data is whole: a discard that fails is reported
// (`onDiscardFailure`), the tenant serves, and the next opening tries again. The empty log (`tenant_empty`) is checked after the marker, as §4 orders them.
//
// Opening drops the tenant's `log.reconcile` scratch storage a crash left (§3), before it opens the
// tenant's storage: no run can be going on then, since a run holds a use. Dropping is the host's
// (`discardScratch`); when it fails, the failure is reported (`onScratchDiscardFailure`) and the
// tenant serves: the scratch storage is not the tenant's data, the next opening tries again, and a
// run drops one left over before it makes its own.
//
// `closeAll` is for stopping: it refuses uses and exclusives from then on, waits for the ones in
// progress, and returns once every tenant is closed.
//
// The pool keeps a small record for each tenant used since it started, open or not: bounded by the
// deployment's tenants, and not worth the races of dropping one a use may be waiting on. So a
// tenant's record is the same object for as long as the pool runs, across every close and opening:
// what holds it (`hold`) holds the tenant, however often it is opened again.
//
// An open tenant is lent only while it is good (02-architecture §7 «Connection»): its storage still usable
// (`usable`; a connection gone does not come back), and its database the one the directory names
// now. Otherwise the use closes it and opens it again, as an exclusive would, the uses on the old
// one first done; reported (`onReopen`). An opening that cannot reach the database is refused with
// `open_failed`, a retry later; the next use tries once more, nothing tries again on its own.
//
// At most `maxOpen` tenants hold a database connection at once (02-architecture §7 «Connection»;
// 01-positioning «Technology choices»): open, opening, closing, or kept unclosed after a close that failed. A use
// that needs a tenant opened takes a place first. With none free it waits in line, first come first
// served: the tenant unused for longest among those idle (open, no use, no exclusive, not closing)
// is closed for it, as an idle tenant is (reads written, high water moved up); with none idle, it
// waits until a place comes back, for at most OPEN_WAIT_MS, then is refused with `pool_full`. The
// connections the pool does not see (a tenant being made, an import's two, the cell's maintenance
// database) are not counted: the deployment's connection budget leaves room for them. A database
// that refuses the connection itself as too many (SQLSTATE 53300) is refused with `pool_full` too.

import {
  type AnchorStore,
  type AppendedHead,
  abortImportOnOpen,
  currentRole,
  finishImport,
  importEventInLog,
  META_KEYS,
  nextRetryDelay,
  noteSessionRole,
  noteSqlReader,
  type OpenTenantDecision,
  type OpenTenantStop,
  openTenant,
  readTail,
  reconcileDeletionRegistry,
  repairLeftovers,
  resumeMigrations,
  runDueDeletions,
  type StorageBackend,
  type TenantStore,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import type { TenantAdmission } from "./admission.ts";
import {
  type AppStorageOpened,
  AppStorageUnavailable,
  DEFAULT_APP_ROLE,
  layerToTell,
  openAppStorageOf,
} from "./app-storage.ts";
import { cleanUpArtifactRequests } from "./artifact-requests.ts";
import { settleArtifactRegister } from "./artifact-settle.ts";
import { storageRefusal } from "./contract-error.ts";
import {
  type ControlPlane,
  isFrozen,
  type TenantEntry,
  type TenantId,
  type UserId,
} from "./control-plane.ts";
import { deferredCode } from "./deletion-deferred.ts";
import { type ImportHold, type ImportHolders, ImportHoldLost } from "./import-holders.ts";
import { closeLocalTenant } from "./local-tenant.ts";
import type { ResidueRunner } from "./residue-runner.ts";
import { DEFAULT_SQL_ROLE, MissingGrants, openSqlRole, type SqlRoleOpened } from "./sql-role.ts";

/** Why an open tenant is closed and opened again for a use (02-architecture §7 «Connection»). */
export type ReopenReason = "connection" | "database" | "sealed" | "withdrawn";

/** A tenant lent by the pool, as the local mode's `LocalTenant`. */
export interface OpenTenant {
  readonly tenant: TenantId;
  readonly owner: UserId;
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  /** Its application-layer storage as opened, or why it could not be; absent where none is kept. */
  readonly app?: AppStorageOpened | AppStorageUnavailable;
  /**
   * The residue clean-up after a use put tombstones (an immediate whole slot's deletion carried out
   * at once), as after the scan's (`TenantPoolOptions.residue`); absent where none is given.
   */
  readonly afterTombstones?: (due: {
    readonly executed: readonly { readonly id: string; readonly seq: number }[];
  }) => void;
}

export interface TenantPoolOptions {
  readonly control: ControlPlane;
  readonly backend: StorageBackend;
  /**
   * Told the head events each write appended to a tenant's storage this pool opened, once it has
   * committed (05-surfaces section 14, what wakes a waiting `activity`); absent, no one is.
   */
  readonly onAppended?: (tenant: TenantId, heads: readonly AppendedHead[]) => void;
  /**
   * A tenant's uses in flight in this process, bounded (02-architecture §5 «Rate limiting and quotas»;
   * `SAVESLOT_TENANT_REQUESTS_MAX`): the server mode's; absent, none.
   */
  readonly admission?: TenantAdmission;
  /** How long a tenant stays open after its last use ends, in milliseconds. */
  readonly idleMs: number;
  /** At most this many tenants hold a connection at once; absent, no bound. */
  readonly maxOpen?: number;
  /**
   * Told that an open tenant was closed and opened again for a use: its storage was no longer
   * usable (`connection`), the directory names another database (`database`), or a write was
   * refused as sealed while no import held the tenant (`sealed`). Its ID only.
   */
  readonly onReopen?: (tenant: TenantId, why: ReopenReason) => void;
  /** Tests only: how long a use waits for a place (OPEN_WAIT_MS otherwise). */
  readonly openWaitMs?: number;
  /**
   * The server mode's import holders (02-architecture §8 «Format versions, export, import and restore»): a tenant whose
   * directory row names an import holder is refused (`importing`) while another session holds its
   * lock, and finished by the re-entry rules when none does. Absent: the mark is not looked at
   * (one process, the local mode's pool or a test's).
   */
  readonly holders?: ImportHolders;
  /**
   * Told that an opening lifted a seal no import accounts for (02-architecture §8 «The hold across processes»):
   * the storage sealed with neither the anchor's import marker nor a holder's mark, as an import
   * whose hold was lost between its confirmation and its seal leaves it. The tenant's ID only.
   */
  readonly onSealLifted?: (tenant: TenantId) => void;
  /**
   * Told that a use was refused with `pool_full`: it waited `wait`, or the database refused the
   * connection as too many (`database`). The tenant's ID only.
   */
  readonly onFull?: (tenant: TenantId, why: "wait" | "database") => void;
  /**
   * A use that waited in line for a place among the open tenants: whether it got one (else it was
   * refused, `pool_full`), how long it waited (milliseconds), the places held then and the limit
   * (02-architecture §9 «The service log»). Not told when a place was free at once.
   */
  readonly onWaited?: (
    tenant: TenantId,
    o: {
      readonly got: boolean;
      readonly ms: number;
      readonly open: number;
      readonly limit: number;
    },
  ) => void;
  /** An opening of a tenant that failed, with its error, once an opening (its uses get it too). */
  readonly onOpenFailed?: (tenant: TenantId, error: unknown) => void;
  /**
   * The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`); `DEFAULT_APP_ROLE` when absent.
   */
  readonly appRole?: string;
  /** The role restricted SQL runs as (06-cli §4.1 `SAVESLOT_SQL_ROLE`); absent: `DEFAULT_SQL_ROLE`. */
  readonly sqlRole?: string;
  /**
   * Whether restricted SQL runs as that role, and when not, why: once a process for each of the two
   * (02-architecture §9 `restricted_sql_role`).
   */
  readonly onSqlRole?: (tenant: TenantId, opened: SqlRoleOpened) => void;
  /**
   * A statement ran as the service's role, as the other may not read every table it names: how many,
   * or undefined when that role is gone or no longer one the session may set; at most once a minute for each tenant (02-architecture §9 `restricted_sql_role_missing`).
   */
  readonly onSqlRoleMissing?: (tenant: TenantId, tables: number | undefined) => void;
  /**
   * A tenant's application-layer storage made, or moved to the role, at its opening, with its
   * layers; or, once a process, one of the first layer that could have two and was not moved
   * (02-architecture §9 `app_storage_layer`).
   */
  readonly onAppStorage?: (tenant: TenantId, opened: AppStorageOpened) => void;
  /**
   * A tenant's application-layer storage that could not be opened: the tenant serves the kernel,
   * and the operations that use the storage answer `unavailable` (02-architecture §9
   * `app_storage_unavailable`).
   */
  readonly onAppStorageUnavailable?: (tenant: TenantId, why: AppStorageUnavailable) => void;
  /**
   * An Artifact the register has as deleted, found in the tenant's storage and deleted again: the
   * database was replaced by an earlier one unnoticed (02-architecture §9 `artifact_deleted_again`).
   */
  readonly onArtifactDeletedAgain?: (tenant: TenantId, artifact: string) => void;
  /**
   * The clean-up of a tenant's expired Artifact idempotency records failed (on opening, before a
   * close, or on the hourly run, `cleanUpArtifactRequests`; 02-architecture §9
   * `artifact_requests_cleanup_failed`): the tenant serves and closes all the same, and the next
   * clean-up deletes them. Standard error otherwise.
   */
  readonly onRequestsCleanupFailed?: (tenant: TenantId, error: unknown) => void;
  /**
   * Told when a use is refused because the tenant's storage format upgrade failed and its back-off
   * has not passed: once a wait, at its first refusal. With the error the failure gave (refused with
   * it again), the storage it failed on, and when the upgrade is tried again.
   */
  readonly onUpgradeBackoff?: (
    tenant: TenantId,
    o: { readonly error: unknown; readonly ref: TenantEntry["ref"]; readonly nextAt: string },
  ) => void;
  readonly now?: () => string;
  /**
   * Told what went wrong closing a tenant, which the pool throws at no one. By default written to
   * standard error: the tenant's ID, what failed and the error's code, nothing of its data.
   */
  readonly onCloseFailure?: (tenant: TenantId, what: CloseFailure, error: unknown) => void;
  /**
   * Drops an import's staging database of the tenant and clears it from the directory; nothing
   * when it is gone. Called when the tenant opens and an import left one (§8 «Re-entry»).
   */
  readonly discardStaging: (tenant: TenantId, staging: string) => Promise<void>;
  /**
   * Told that a staging database with no import marker could not be discarded on opening; the
   * tenant serves anyway. By default written to standard error: the tenant's ID and the error's code.
   */
  readonly onDiscardFailure?: (tenant: TenantId, error: unknown) => void;
  /**
   * Drops the tenant's `log.reconcile` scratch storage; nothing when there is none. Called when the
   * tenant opens, for one a crash left (§3).
   */
  readonly discardScratch: (tenant: TenantId) => Promise<void>;
  /**
   * Told that a `log.reconcile` scratch storage could not be dropped on opening; the tenant serves
   * anyway. By default written to standard error: the tenant's ID and the error's code.
   */
  readonly onScratchDiscardFailure?: (tenant: TenantId, error: unknown) => void;
  /**
   * Told when reconciling the deletion registry on opening met an error of its own: the tenant
   * serves all the same; the next opening reconciles again. Standard error otherwise.
   */
  readonly onRegistryDeferred?: (tenant: TenantId, error: unknown) => void;
  /**
   * Told when a deletion due on opening was not carried out (02-architecture «Physical erasure on time»: it stays
   * pending, overdue, and is tried again): its ID and why. Standard error otherwise.
   */
  readonly onDeletionDeferred?: (
    tenant: TenantId,
    deletion: string,
    reason: string,
    code?: string,
  ) => void;
  /**
   * Told when what a cancellation of an earlier release left on a row could not be put right on
   * opening (03-deletion «Cancelling a deletion and the grace period»): the row's or entity's ID (empty: the
   * looking itself failed) and an error's code, `differs` without one. The tenant serves all the
   * same; the next opening tries again. Standard error otherwise.
   */
  readonly onRowNotRepaired?: (tenant: TenantId, row: string, code: string) => void;
  /**
   * The residue clean-up (02-architecture §7 «Physical erasure on time»): told after an execution of due
   * deletions by the scan that put tombstones (`afterDue`), and after every opening (`opened`: the
   * tombstones its own execution put, or one not done before tried again on opening). Not waited
   * for: its outcome is no failure of the execution or the opening. Absent: none runs (tests).
   */
  readonly residue?: Pick<ResidueRunner, "afterDue" | "opened">;
  /**
   * Told when a migration a crash left started could not be taken up on opening, for an error that
   * is not the build failing (a lost connection, a timeout): its ID and SQLSTATE, no error text. The
   * tenant serves on its earlier version; the next opening tries again. Standard error otherwise.
   */
  readonly onMigrationDeferred?: (
    tenant: TenantId,
    migration: string,
    sqlState: string | undefined,
  ) => void;
  /**
   * Told when the build of a migration taken up on opening failed: its ID and what failed (IDs and
   * the kind, no value; 08 «Failure and crash»). Standard error otherwise.
   */
  readonly onMigrationFailed?: (
    tenant: TenantId,
    migration: string,
    detail: string | undefined,
  ) => void;
}

/** What an `exclusive` that refuses tells the uses arriving meanwhile. */
export type ExclusiveRefusal = "importing" | "restoring";

/** What went wrong closing a tenant: its reads not written, its high water not moved, its storage not closed. */
export type CloseFailure = "reads_not_flushed" | "high_water_not_advanced" | "close_failed";

/** Why a tenant cannot be lent. Stable codes; no user data. */
export type TenantPoolFailure =
  /** No such tenant in the directory. */
  | "unknown_tenant"
  /** Registered, its creation not finished. */
  | "tenant_creating"
  /** The tenant's storage has no events. */
  | "tenant_empty"
  /** The tenant's storage did not close and is still open: it cannot be opened again yet. */
  | "close_failed"
  /** The pool is closed (closeAll). */
  | "pool_closed"
  /**
   * A whole tenant's deletion holds the tenant (02-architecture §9 «Deleting a whole tenant (server mode)»): an
   * import is not begun on it, nor is a tenant being carried out (`purging`) opened. Answered as
   * busy.
   */
  | "tenant_deleting"
  /** The tenant's database could not be reached to open it: retry later. */
  | "open_failed"
  /** The tenant has its bound of uses in flight in this process (`admission`): retry shortly. */
  | "requests_max"
  /**
   * Every place is held and none came free within OPEN_WAIT_MS, or the database refused the
   * connection as too many: retry shortly.
   */
  | "pool_full"
  /** An import holds the tenant in this process (not the anchor's `import_in_progress`). */
  | "importing"
  /** A restore holds the tenant in this process (not the anchor's `restore_in_progress`). */
  | "restoring"
  /**
   * An exclusive that refuses holds the tenant: another one is not queued. The error's `holder`
   * says which (`importing`, `restoring`).
   */
  | "busy"
  /**
   * An import's staging database could not be discarded on opening, with the import's marker there:
   * the import is not rolled back yet; the next use tries again.
   */
  | "staging_not_discarded"
  | OpenTenantStop;

export class TenantPoolError extends Error {
  override readonly name = "TenantPoolError";
  readonly code: TenantPoolFailure;
  /** With `busy`: what the exclusive holding the tenant refuses its uses with. */
  readonly holder?: ExclusiveRefusal;
  constructor(code: TenantPoolFailure, message: string, o: { holder?: ExclusiveRefusal } = {}) {
    super(message);
    this.code = code;
    if (o.holder !== undefined) this.holder = o.holder;
  }
}

/** How long a use waits for a place among the `maxOpen` before it is refused with `pool_full`. */
export const OPEN_WAIT_MS = 5_000;

/** The SQLSTATE with which PostgreSQL refuses a connection past its `max_connections`. */
const TOO_MANY_CONNECTIONS = "53300";

/** A storage format upgrade that failed on opening, and when it is tried again. */
interface UpgradeFailure {
  /** The failure's error: a use refused meanwhile gets it again. */
  readonly error: unknown;
  /** The storage whose upgrade failed. */
  readonly ref: TenantEntry["ref"];
  readonly delayMs: number;
  /** When it failed (`now`): a clock set back before it ends the wait. */
  readonly failedAt: string;
  readonly nextAt: string;
  /** The first refusal of this wait was told. */
  told: boolean;
}

interface Slot {
  /** The opening in progress or done; none while closed. */
  opening?: Promise<OpenTenant> | undefined;
  /** The opening has resolved: the tenant is open. */
  open?: boolean | undefined;
  /** The storage lent while open, and the reference it was opened by. */
  lent?: { readonly store: TenantStore; readonly ref: TenantEntry["ref"] } | undefined;
  /**
   * A write on the storage lent was refused as sealed (`tenant_sealed`), seen where the storage
   * writes (`watchingSeal`), whatever the use made of the refusal: the next use whose row names no
   * import holding the tenant opens it again, and the opening lifts a seal no import accounts for
   * (02-architecture §8 «The hold across processes»). The server mode only (`holders`).
   */
  sealedSeen?: boolean | undefined;
  /**
   * Opened while a whole tenant's deletion froze it (a revocation's use): what an opening carries
   * out for the tenant was left undone, so the first use after a withdrawal opens it again
   * (02-architecture §9 «Deleting a whole tenant (server mode)»).
   */
  frozen?: boolean | undefined;
  /** It holds one of the `maxOpen` places: from before it is opened until its connection is gone. */
  place?: boolean | undefined;
  /** A place being waited for, shared by the uses of this tenant that need it. */
  placing?: Promise<void> | undefined;
  /** When its last use ended (monotonic): the idle tenant unused for longest is closed first. */
  lastUsed: number;
  /**
   * Requests holding it between their uses (`hold`): not idle while any does. Takes no place and
   * holds back no exclusive and no `closeAll`.
   */
  holds: number;
  uses: number;
  idle?: ReturnType<typeof setTimeout> | undefined;
  /** A close in progress: a use waits for it before opening the tenant again. */
  closing?: Promise<void> | undefined;
  /** Set while an `exclusive` holds the tenant: uses wait for it. */
  gate?: Promise<void> | undefined;
  /** Set while an `exclusive` that refuses holds it: uses are refused with it, not queued. */
  refuse?: ExclusiveRefusal | undefined;
  /** Called when the last use ends, for an `exclusive` or a `closeAll` waiting on them. */
  drained?: (() => void) | undefined;
  /** A storage whose close failed: closed again before the tenant is opened anew. */
  unclosed?: TenantStore | undefined;
}

const codeOf = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : e instanceof Error ? e.name : "error";
};

const reportToStderr = (tenant: TenantId, what: CloseFailure, error: unknown): void => {
  console.error(`saveslot tenant pool: ${what} for ${tenant}: ${codeOf(error)}`);
};

/** The idempotency records' clean-up failed: the error's code or name only. */
const reportRequestsToStderr = (tenant: TenantId, error: unknown): void => {
  console.error(
    `saveslot tenant pool: artifact_requests_cleanup_failed for ${tenant}: ${codeOf(error)}`,
  );
};

/** A migration whose build failed on opening, with what failed: IDs and the kind, no value. */
const reportMigrationFailedToStderr = (
  tenant: TenantId,
  migration: string,
  detail: string | undefined,
): void => {
  console.error(
    `saveslot tenant pool: migration_failed for ${tenant}: ${migration}${detail !== undefined ? `: ${detail}` : ""}`,
  );
};

const reportMigrationToStderr = (
  tenant: TenantId,
  migration: string,
  sqlState: string | undefined,
): void => {
  console.error(
    `saveslot tenant pool: migration_deferred for ${tenant}: ${migration}${sqlState !== undefined ? ` (${sqlState})` : ""}`,
  );
};

const reportDiscardToStderr = (tenant: TenantId, error: unknown): void => {
  console.error(`saveslot tenant pool: staging_not_discarded for ${tenant}: ${codeOf(error)}`);
};

const reportRegistryToStderr = (tenant: TenantId, error: unknown): void => {
  console.error(`saveslot tenant pool: deletion_registry_deferred for ${tenant}: ${codeOf(error)}`);
};

const reportDeletionToStderr = (
  tenant: TenantId,
  deletion: string,
  reason: string,
  code?: string,
): void => {
  console.error(
    `saveslot tenant pool: deletion_overdue for ${tenant}: ${deletion} ${reason}${code === undefined ? "" : ` (${code})`}`,
  );
};

const reportRowToStderr = (tenant: TenantId, row: string, code: string): void => {
  console.error(`saveslot tenant pool: row_not_repaired for ${tenant}: ${row} ${code}`);
};

const reportScratchDiscardToStderr = (tenant: TenantId, error: unknown): void => {
  console.error(`saveslot tenant pool: scratch_not_discarded for ${tenant}: ${codeOf(error)}`);
};

/** Tests only: what `TenantPool.stateForTests` gives, for checking the pool's invariants. */
export interface TenantPoolState {
  readonly closed: boolean;
  /** The places held. */
  readonly held: number;
  /** The uses waiting in line. */
  readonly line: number;
  /** Idle tenants being closed to free a place. */
  readonly evicting: number;
  /** The idle tenant the next eviction would close, if any. */
  readonly idlest: TenantId | undefined;
  readonly slots: readonly {
    readonly tenant: TenantId;
    readonly place: boolean;
    readonly open: boolean;
    readonly opening: boolean;
    readonly closing: boolean;
    readonly unclosed: boolean;
    readonly uses: number;
    /** Requests holding it between their uses. */
    readonly holds: number;
    readonly gate: boolean;
    readonly idleTimer: boolean;
    readonly placing: boolean;
  }[];
}

/** Whether two references name the same storage: same kind, and same cell and database. */
function sameRef(a: TenantEntry["ref"], b: TenantEntry["ref"]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A use waiting in line for a place. */
interface Waiter {
  readonly tenant: TenantId;
  /** When it came in line (`performance.now()`). */
  readonly since: number;
  readonly resolve: () => void;
  readonly reject: (e: TenantPoolError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class TenantPool {
  readonly options: TenantPoolOptions;
  readonly #slots = new Map<TenantId, Slot>();
  #closed = false;
  /** A holder connection of the pool's own is open (`#finishGated`): at most one at once. */
  #finishing = false;
  /** The places held. */
  #held = 0;
  /** The uses waiting for a place, in the order they came. */
  readonly #line: Waiter[] = [];
  /** Idle tenants being closed to free a place. */
  #evicting = 0;
  /**
   * Tenants whose close failed and was tried again for the line now waiting: each is tried once
   * while someone waits, not again and again; forgotten when the line is empty.
   */
  readonly #retried = new Set<TenantId>();
  /** Tenants whose storage format upgrade failed on opening, and their back-off (see the head). */
  readonly #upgradeFailed = new Map<TenantId, UpgradeFailure>();
  /** The tenants of the first layer told, once a process, that they could have two. */
  readonly #appCouldTold = new Set<TenantId>();
  /** Told so far that restricted SQL has its role, and that it has not: once each. */
  readonly #sqlRoleTold = new Set<boolean>();
  readonly #missingGrants = new MissingGrants((tenant, tables) =>
    this.options.onSqlRoleMissing?.(tenant as TenantId, tables),
  );

  constructor(o: TenantPoolOptions) {
    this.options = o;
  }

  /**
   * Tests only: the pool's state as it is, for checks of its invariants between the steps of a
   * schedule. Reads, never changes; nothing else may depend on it.
   */
  stateForTests(): TenantPoolState {
    return {
      closed: this.#closed,
      held: this.#held,
      line: this.#line.length,
      evicting: this.#evicting,
      idlest: this.#idlest(),
      slots: [...this.#slots].map(([tenant, s]) => ({
        tenant,
        place: s.place === true,
        open: s.open === true,
        opening: s.opening !== undefined,
        closing: s.closing !== undefined,
        unclosed: s.unclosed !== undefined,
        uses: s.uses,
        holds: s.holds,
        gate: s.gate !== undefined,
        idleTimer: s.idle !== undefined,
        placing: s.placing !== undefined,
      })),
    };
  }

  #now(): string {
    return this.options.now?.() ?? new Date().toISOString();
  }

  #slot(tenant: TenantId): Slot {
    let s = this.#slots.get(tenant);
    if (s === undefined) {
      s = { uses: 0, lastUsed: 0, holds: 0 };
      this.#slots.set(tenant, s);
    }
    return s;
  }

  /** Runs `fn` with the tenant open; it is not closed while `fn` runs. */
  async use<T>(
    tenant: TenantId,
    fn: (t: OpenTenant) => Promise<T>,
    o: {
      /**
       * The tenant's row of the directory, when the caller has read it already (a request's
       * authentication): compared with what is open, so that a request reads it once.
       */
      readonly entry?: TenantEntry;
      /**
       * A use the service makes for itself, not for a request: not counted among the tenant's uses
       * in flight (`admission`). Said where it is meant; every other use is counted.
       */
      readonly internal?: true;
      /**
       * The pool's own upkeep (`cleanUpArtifactRequests`), not a use the tenant's idleness counts:
       * its last use and its idle time stay as they were; on a tenant not open once it may go on,
       * nothing is opened and `fn` is not run (the answer is undefined).
       */
      readonly background?: true;
    } = {},
  ): Promise<T> {
    this.#refuseClosed();
    // A tenant's uses in flight in this process, bounded (02-architecture §5 «Rate limiting and quotas»): past
    // the bound, refused at once (`rate_limited`, `busy`) rather than waiting behind the others,
    // a request's authentication included, which reads the tenant before anything else.
    let leave: (() => void) | undefined;
    if (o.internal !== true && this.options.admission !== undefined) {
      leave = this.options.admission.enter(tenant);
      if (leave === undefined) {
        throw new TenantPoolError("requests_max", "the tenant has its bound of uses in flight");
      }
    }
    try {
      return await this.#use(tenant, fn, o);
    } finally {
      leave?.();
    }
  }

  async #use<T>(
    tenant: TenantId,
    fn: (t: OpenTenant) => Promise<T>,
    o: { readonly entry?: TenantEntry; readonly internal?: true; readonly background?: true },
  ): Promise<T> {
    const slot = this.#slot(tenant);
    // What the directory names now: read here only when it was not given.
    let entry = o.entry ?? (await this.options.control.tenant(tenant));
    // An import holding the tenant: this process's own refuses at its gate first, so that the
    // process holding the lock never takes its own import for one whose process ended.
    if (entry?.importHolder !== undefined && this.options.holders !== undefined) {
      if (slot.refuse !== undefined) {
        throw new TenantPoolError(slot.refuse, `the tenant is held: ${slot.refuse}`);
      }
      entry = await this.#settleHolder(tenant, this.options.holders);
    }
    // A whole tenant's deletion past its point of no return: closed here and not opened again, so
    // that its database can be dropped (02-architecture §7 «Connection», «Reopening»).
    if (entry?.deletion?.state === "purging") {
      if (slot.open === true || slot.opening !== undefined || slot.unclosed !== undefined) {
        await this.exclusive(tenant, async () => {}).catch(() => {});
      }
      throw new TenantPoolError("tenant_deleting", "the tenant is being deleted");
    }
    // Frozen by a whole tenant's deletion: nothing runs for it in the background, and the service
    // makes no use of it for itself (§9 «Deleting a whole tenant (server mode)»). A request's use
    // got past authentication, which refuses a frozen tenant's credentials, only as a revocation.
    if (entry?.deletion?.state === "deleting" && (o.internal === true || o.background === true)) {
      throw new TenantPoolError("tenant_deleting", "the tenant is being deleted");
    }
    // An exclusive holding the tenant and a close in progress, until neither: an exclusive may begin
    // while a close is waited for, and a close may be an exclusive's. The old storage is closed
    // first: opening it again meanwhile would meet its single-writer lock.
    for (;;) {
      if (slot.gate !== undefined) {
        if (slot.refuse !== undefined) {
          throw new TenantPoolError(slot.refuse, `the tenant is held: ${slot.refuse}`);
        }
        await slot.gate;
      } else if (slot.closing !== undefined) await slot.closing;
      else if (slot.unclosed !== undefined && slot.opening === undefined) {
        await this.#close(tenant);
        if (slot.unclosed !== undefined) {
          throw new TenantPoolError("close_failed", "the tenant's storage did not close");
        }
      } else if (slot.opening !== undefined && slot.open !== true) {
        // An open in progress read the directory before this use began: seen through first, then
        // compared like any open tenant.
        await slot.opening.then(
          () => {},
          () => {},
        );
      } else {
        const why = this.#stale(slot, entry);
        if (why === undefined) break;
        // The upkeep does not reopen it either: the next real use does.
        if (o.background !== undefined) return undefined as T;
        // Closed as an exclusive closes it (the uses on it first done), then opened below.
        this.#reportReopen(tenant, why);
        await this.exclusive(tenant, async () => {});
      }
    }
    this.#refuseClosed();
    // The pool's own upkeep opens nothing: a tenant that closed while this waited stays closed,
    // and `fn` is not run.
    if (o.background !== undefined && slot.open !== true) return undefined as T;
    if (slot.idle !== undefined) {
      clearTimeout(slot.idle);
      slot.idle = undefined;
    }
    slot.uses++;
    try {
      // An upgrade that failed and is waiting out its back-off: refused before taking a place.
      if (slot.opening === undefined && !slot.place) {
        const refused = this.#backingOff(tenant, entry?.ref);
        if (refused !== undefined) throw refused.error;
      }
      if (slot.opening === undefined && !slot.place) {
        // One place for the tenant, however many of its uses need it: the first waits, the others
        // wait with it. Nothing closes it meanwhile: it has uses.
        if (slot.placing === undefined) {
          const placing = this.#takePlace(tenant).then(() => {
            slot.place = true;
          });
          slot.placing = placing;
          void placing
            .finally(() => {
              if (slot.placing === placing) slot.placing = undefined;
            })
            .catch(() => {});
        }
        await slot.placing;
      }
      if (slot.opening === undefined) {
        const p = this.#open(tenant);
        slot.opening = p;
        p.then(
          (t) => {
            if (slot.opening === p) {
              slot.open = true;
              slot.lent = { store: t.store, ref: t.ref };
              slot.sealedSeen = false;
            }
          },
          // A tenant that did not open is not kept, nor its place: the next use tries again.
          (e: unknown) => {
            try {
              this.options.onOpenFailed?.(tenant, e);
            } catch {
              // A report that fails is not the pool's failure.
            }
            if (slot.opening === p) slot.opening = undefined;
            this.#settle(slot);
          },
        );
      }
      return await fn(await slot.opening);
    } finally {
      slot.uses--;
      // Every use but the pool's own upkeep moves the last use, also one that ends while another
      // is still under way: the upkeep ending last must not leave an earlier last use behind.
      if (o.background === undefined) slot.lastUsed = performance.now();
      if (slot.uses === 0) {
        slot.drained?.();
        if (slot.holds === 0) this.#idleNow(tenant, slot);
      }
    }
  }

  /**
   * Keeps the tenant from counting as idle until the function given back is called (once; a second
   * call does nothing): a request's authentication takes it inside its use, so that its tenant is
   * not closed for another before its operation's use begins (02-architecture §7 «Connection»). Only
   * inside a use of the tenant. It opens nothing and takes no place; an exclusive still closes the
   * tenant, and `closeAll` does not wait for it.
   */
  hold(tenant: TenantId): () => void {
    const slot = this.#slots.get(tenant);
    if (slot === undefined || slot.uses === 0) {
      throw new Error("a tenant is held only inside a use of it");
    }
    slot.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      slot.holds--;
      if (slot.holds === 0 && slot.uses === 0) {
        slot.lastUsed = performance.now();
        this.#idleNow(tenant, slot);
      }
    };
  }

  /** A tenant no use and no hold has: open, it waits its idle time, and the line may have it. */
  #idleNow(tenant: TenantId, slot: Slot): void {
    if (this.#closed || slot.opening === undefined || slot.gate !== undefined) return;
    if (slot.idle !== undefined) clearTimeout(slot.idle);
    // What is left of its idle time since its last use (all of it, after a use just ended).
    const left = Math.max(0, this.options.idleMs - (performance.now() - slot.lastUsed));
    slot.idle = setTimeout(() => void this.#close(tenant), left);
    slot.idle.unref?.();
    // Idle now: one a use in line may have the place of.
    this.#pump();
  }

  /**
   * Why an open tenant is not to be lent as it is: its storage no longer usable, or another database
   * named for it than the one open; none when it is good, or not open.
   */
  #stale(slot: Slot, entry: TenantEntry | undefined): ReopenReason | undefined {
    if (slot.open !== true || slot.lent === undefined) return undefined;
    if (slot.lent.store.usable === false) return "connection";
    // A tenant gone from the directory is not opened again here: what refuses it is not the pool.
    if (entry !== undefined && !sameRef(entry.ref, slot.lent.ref)) return "database";
    // Sealed with no import holding the tenant (the row read for this use says so): what a hold
    // lost between its confirmation and its seal leaves. While an import holds it, the use was
    // refused before it got here.
    if (slot.sealedSeen === true && entry?.importHolder === undefined) return "sealed";
    // Opened while frozen, the deletion withdrawn since: opened again, to carry out what was left.
    if (slot.frozen === true && entry !== undefined && !isFrozen(entry)) return "withdrawn";
    return undefined;
  }

  #reportReopen(tenant: TenantId, why: ReopenReason): void {
    try {
      this.options.onReopen?.(tenant, why);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  /** Takes one of the `maxOpen` places: at once while one is free and no one is in line; else in line. */
  #takePlace(tenant: TenantId): Promise<void> {
    const max = this.options.maxOpen;
    if (max === undefined || (this.#line.length === 0 && this.#held < max)) {
      this.#held++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = this.#line.indexOf(waiter);
        if (i >= 0) this.#line.splice(i, 1);
        this.#reportFull(tenant, "wait");
        this.#reportWaited(waiter, false);
        reject(new TenantPoolError("pool_full", "every place for an open tenant is held"));
      }, this.options.openWaitMs ?? OPEN_WAIT_MS);
      const waiter: Waiter = { tenant, since: performance.now(), resolve, reject, timer };
      this.#line.push(waiter);
      this.#pump();
    });
  }

  /**
   * Gives the places that are free to the uses in line, in order; for those still waiting, closes
   * as many idle tenants (unused for longest first) as are not being closed already.
   */
  #pump(): void {
    const max = this.options.maxOpen;
    if (max === undefined) return;
    while (this.#line.length > 0 && this.#held < max) {
      const w = this.#line.shift() as Waiter;
      clearTimeout(w.timer);
      this.#held++;
      this.#reportWaited(w, true);
      w.resolve();
    }
    if (this.#line.length === 0) this.#retried.clear();
    while (this.#line.length > this.#evicting) {
      // An idle tenant first; else one whose close failed, its close tried once more (it still
      // holds a connection, so its place counts; nothing else would ever try again).
      const victim = this.#idlest() ?? this.#unclosedToRetry();
      if (victim === undefined) return;
      this.#evicting++;
      void this.#close(victim).finally(() => {
        this.#evicting--;
        this.#pump();
      });
    }
  }

  /** The idle tenant unused for longest: open, no use, no exclusive, not closing, holding a place. */
  /** How a wait in line ended, to `onWaited`: a report that fails is not the pool's failure. */
  #reportWaited(w: Waiter, got: boolean): void {
    try {
      this.options.onWaited?.(w.tenant, {
        got,
        ms: Math.round(performance.now() - w.since),
        open: this.#held,
        limit: this.options.maxOpen ?? 0,
      });
    } catch {
      // Not the pool's failure.
    }
  }

  #idlest(): TenantId | undefined {
    let found: [TenantId, Slot] | undefined;
    for (const [tenant, s] of this.#slots) {
      if (
        s.place === true &&
        s.open === true &&
        s.uses === 0 &&
        s.holds === 0 &&
        s.gate === undefined &&
        s.closing === undefined &&
        s.unclosed === undefined &&
        (found === undefined || s.lastUsed < found[1].lastUsed)
      ) {
        found = [tenant, s];
      }
    }
    return found?.[0];
  }

  /** An unused tenant whose close failed, not yet tried again for the line waiting now. */
  #unclosedToRetry(): TenantId | undefined {
    for (const [tenant, s] of this.#slots) {
      if (
        s.place === true &&
        s.unclosed !== undefined &&
        s.opening === undefined &&
        s.uses === 0 &&
        s.gate === undefined &&
        s.closing === undefined &&
        !this.#retried.has(tenant)
      ) {
        this.#retried.add(tenant);
        return tenant;
      }
    }
    return undefined;
  }

  /** Gives the tenant's place back once it holds no connection: not open, not closing, nothing unclosed. */
  #settle(slot: Slot): void {
    if (
      slot.place === true &&
      slot.opening === undefined &&
      slot.closing === undefined &&
      slot.unclosed === undefined
    ) {
      slot.place = false;
      this.#held--;
      this.#pump();
    }
  }

  #reportFull(tenant: TenantId, why: "wait" | "database"): void {
    try {
      this.options.onFull?.(tenant, why);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  /**
   * Waits for the uses in progress, holds new ones back, closes the tenant, then runs `fn`. Not
   * reentrant: a `use` or `exclusive` of the same tenant inside `fn` waits for `fn`, for ever.
   * With `refuse`, from taking the gate to the end, uses are refused with it at once and another
   * exclusive with `busy` (its `holder` the `refuse` given here), rather than queued.
   */
  async exclusive<T>(
    tenant: TenantId,
    fn: () => Promise<T>,
    opts: { readonly refuse?: ExclusiveRefusal } = {},
  ): Promise<T> {
    this.#refuseClosed();
    const slot = this.#slot(tenant);
    while (slot.gate !== undefined) {
      if (slot.refuse !== undefined) {
        throw new TenantPoolError("busy", `the tenant is held: ${slot.refuse}`, {
          holder: slot.refuse,
        });
      }
      await slot.gate;
    }
    this.#refuseClosed();
    let release = () => {};
    slot.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    slot.refuse = opts.refuse;
    try {
      if (slot.uses > 0) {
        await new Promise<void>((resolve) => {
          slot.drained = resolve;
        });
      }
      slot.drained = undefined;
      await this.#close(tenant);
      if (slot.unclosed !== undefined) {
        throw new TenantPoolError("close_failed", "the tenant's storage did not close");
      }
      return await fn();
    } finally {
      slot.gate = undefined;
      slot.refuse = undefined;
      release();
    }
  }

  /**
   * Carries out the deletions due by `now` in each of `tenants` (the server's scan, 02-architecture
   * «Background tasks»), opening each as a use does. Its opening carries them out already (step 5); a tenant
   * open already gets them here. One not carried out stays pending (overdue) and is reported; the
   * next scan tries again. Never throws: a tenant that fails to open is reported and the rest go on;
   * the pool closing (the process stopping) ends the run, unreported.
   */
  async runDue(tenants: readonly TenantId[], now: string): Promise<void> {
    const report = (tenant: TenantId, deletion: string, reason: string, error?: unknown) => {
      try {
        (this.options.onDeletionDeferred ?? reportDeletionToStderr)(
          tenant,
          deletion,
          reason,
          deferredCode(error),
        );
      } catch {
        // A report that fails is not the pool's failure.
      }
    };
    for (const tenant of tenants) {
      try {
        // The service's own use, not a request's: not counted against the tenant's bound, so that
        // due deletions are not put off while it is busy (02-architecture §5 «Rate limiting and quotas»).
        const r = await this.use(
          tenant,
          (t) => runDueDeletions(t.store, t.anchor, { tenant, now }),
          { internal: true },
        );
        for (const f of r.failed) report(tenant, f.id, f.reason, f.error);
        if ("highWaterError" in r)
          this.#report(tenant, "high_water_not_advanced", r.highWaterError);
        if (r.executed.length > 0) void this.options.residue?.afterDue(tenant, r);
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code?.toString() ?? "error";
        if (code === "pool_closed") return;
        report(tenant, "", code);
      }
    }
  }

  /**
   * The rows of the index of shares that a withdrawal or an Artifact's deletion left behind
   * (12-artifacts/06-sharing «6. Where it is stored»), with the clean-up below. Never throws.
   */
  async #tidyShares(tenant: TenantId, store: TenantStore): Promise<void> {
    try {
      await this.options.control.artifactShares?.tidy(
        tenant,
        store,
        this.options.appRole ?? DEFAULT_APP_ROLE,
      );
    } catch (e) {
      this.#requestsCleanupFailed(tenant, e);
    }
  }

  /**
   * The hourly clean-up of expired Artifact idempotency records (./artifact-requests.ts) in each
   * tenant open now, as a use; a closed tenant is not opened for it (its next opening cleans up).
   * Never throws: a failure is reported (`onRequestsCleanupFailed`) and the rest go on; the pool
   * closing ends the run.
   */
  async cleanUpArtifactRequests(now: string): Promise<void> {
    const open = [...this.#slots].filter(([, slot]) => slot.open === true).map(([t]) => t);
    for (const tenant of open) {
      const slot = this.#slots.get(tenant);
      if (slot?.open !== true || slot.closing !== undefined) continue;
      try {
        await this.use(
          tenant,
          async (t) => {
            if (t.app === undefined || t.app instanceof AppStorageUnavailable) return;
            await cleanUpArtifactRequests(
              t.store,
              this.options.appRole ?? DEFAULT_APP_ROLE,
              now,
              (e) => this.#requestsCleanupFailed(tenant, e),
            );
            await this.#tidyShares(tenant, t.store);
          },
          // The service's own upkeep, not a request's: not counted against the tenant's bound, so
          // a busy tenant does not keep its expired records (02-architecture §5 «Rate limiting and quotas»).
          { background: true, internal: true },
        );
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        if (code === "pool_closed") return;
        // An import or a restore holding the tenant: its own opening after it cleans up.
        // Frozen by a whole tenant's deletion: nothing runs for it; withdrawn, it is opened again.
        if (
          e instanceof TenantPoolError &&
          (code === "importing" || code === "restoring" || code === "tenant_deleting")
        )
          continue;
        this.#requestsCleanupFailed(tenant, e);
      }
    }
  }

  #requestsCleanupFailed(tenant: TenantId, error: unknown): void {
    try {
      (this.options.onRequestsCleanupFailed ?? reportRequestsToStderr)(tenant, error);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  /**
   * For stopping: refuses uses and exclusives from now on, waits for the ones in progress, and
   * closes every tenant (writing its reads and moving its high water first); returns when all are.
   */
  async closeAll(): Promise<void> {
    this.#closed = true;
    // The uses in line get no place now.
    for (const w of this.#line.splice(0)) {
      clearTimeout(w.timer);
      w.reject(new TenantPoolError("pool_closed", "the pool is closed"));
    }
    await Promise.all(
      [...this.#slots].map(async ([tenant, slot]) => {
        while (slot.gate !== undefined) await slot.gate;
        if (slot.uses > 0) {
          await new Promise<void>((resolve) => {
            slot.drained = resolve;
          });
          slot.drained = undefined;
        }
        await this.#close(tenant);
      }),
    );
  }

  #refuseClosed(): void {
    if (this.#closed) throw new TenantPoolError("pool_closed", "the pool is closed");
  }

  /** A migration taken up on opening that did not get through (not the build failing): logged. */
  #reportMigration(
    tenant: TenantId,
    r:
      | { readonly outcome: "deferred"; readonly migration: string; readonly sqlState?: string }
      | { readonly outcome: "failed"; readonly migration: string; readonly detail?: string },
  ): void {
    try {
      if (r.outcome === "deferred")
        (this.options.onMigrationDeferred ?? reportMigrationToStderr)(
          tenant,
          r.migration,
          r.sqlState,
        );
      else
        (this.options.onMigrationFailed ?? reportMigrationFailedToStderr)(
          tenant,
          r.migration,
          r.detail,
        );
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  #reportDiscard(tenant: TenantId, error: unknown): void {
    try {
      (this.options.onDiscardFailure ?? reportDiscardToStderr)(tenant, error);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  #reportScratchDiscard(tenant: TenantId, error: unknown): void {
    try {
      (this.options.onScratchDiscardFailure ?? reportScratchDiscardToStderr)(tenant, error);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  #report(tenant: TenantId, what: CloseFailure, error: unknown): void {
    try {
      (this.options.onCloseFailure ?? reportToStderr)(tenant, what, error);
    } catch {
      // A report that fails is not the pool's failure.
    }
  }

  /**
   * Closes the tenant if it is open, after a close in progress: reads written, high water moved up,
   * storage closed; a storage kept from a close that failed is closed again first. Never rejects:
   * what fails is reported, and a storage that did not close is kept in `unclosed`.
   */
  async #close(tenant: TenantId): Promise<void> {
    const slot = this.#slots.get(tenant);
    if (slot === undefined) return;
    if (slot.idle !== undefined) {
      clearTimeout(slot.idle);
      slot.idle = undefined;
    }
    while (slot.closing !== undefined) await slot.closing;
    const opening = slot.opening;
    const unclosed = slot.unclosed;
    // The database it was opened on, for the high water below.
    const openedRef = slot.lent?.ref;
    if (opening === undefined && unclosed === undefined) return;
    slot.opening = undefined;
    slot.open = undefined;
    slot.lent = undefined;
    slot.unclosed = undefined;
    const closing = (async () => {
      if (unclosed !== undefined) {
        try {
          await unclosed.close();
        } catch (e) {
          slot.unclosed = unclosed;
          this.#report(tenant, "close_failed", e);
          return;
        }
      }
      const t = await opening?.catch(() => undefined);
      if (t === undefined) return;
      try {
        // The database an import's swap replaced (the directory names another now): its log's end
        // is not the tenant's, and does not push the high water (§8).
        const now = await this.options.control.tenant(tenant).catch(() => undefined);
        const current = now === undefined || openedRef === undefined || sameRef(now.ref, openedRef);
        const r = await closeLocalTenant({ ...t, user: t.owner }, this.#now(), {
          advanceHighWater: current,
          // Frozen by a whole tenant's deletion: no expired record is deleted (§7), here neither.
          ...(t.app !== undefined &&
          !(t.app instanceof AppStorageUnavailable) &&
          !(now !== undefined && isFrozen(now))
            ? {
                requests: {
                  role: this.options.appRole ?? DEFAULT_APP_ROLE,
                  onFailed: (e: unknown) => this.#requestsCleanupFailed(tenant, e),
                },
              }
            : {}),
        });
        if (r.readsError !== undefined) this.#report(tenant, "reads_not_flushed", r.readsError);
        if (r.highWaterError !== undefined) {
          this.#report(tenant, "high_water_not_advanced", r.highWaterError);
        }
      } catch (e) {
        this.#report(tenant, "close_failed", e);
        // A storage no longer usable holds nothing to close again (its connection is gone): it is
        // let go. Any other is kept, and closed again before the tenant is opened anew.
        if (t.store.usable !== false) slot.unclosed = t.store;
      }
    })();
    slot.closing = closing;
    await closing;
    if (slot.closing === closing) slot.closing = undefined;
    this.#settle(slot);
  }

  /** Opens the tenant as the directory routes it now, and checks that it serves. */
  /**
   * A tenant whose row names an import holder (02-architecture §8 «Format versions, export, import and restore»): another
   * session holds the lock, `importing`; none does, the import's process ended: this one takes the
   * lock (another finder having it, `importing`, not waited for), finishes the import by the
   * re-entry rules under the tenant's exclusive, clears the mark last, and releases the lock.
   * Gives the row as it is then.
   */
  async #settleHolder(tenant: TenantId, holders: ImportHolders): Promise<TenantEntry | undefined> {
    const importing = () => new TenantPoolError("importing", "the tenant is being imported into");
    if (await holders.held(tenant)) throw importing();
    const settled = await this.#finishGated(async () => {
      const hold = await holders.take(tenant);
      if (hold === undefined) throw importing();
      try {
        // Read again under the lock: another finder may have finished it meanwhile.
        const now = await this.options.control.tenant(tenant);
        if (now?.importHolder === undefined) return { now };
        await this.exclusive(tenant, () => this.#finishAbandoned(tenant, now, hold));
        await hold.clear(now.importHolder);
        return undefined;
      } finally {
        await hold.release();
      }
    });
    return settled !== undefined ? settled.now : await this.options.control.tenant(tenant);
  }

  /**
   * Runs `fn`, which holds a holder connection of the pool's own (an opening that finishes an
   * import or lifts a seal; a use that finishes one whose holder ended), only while no other such
   * runs in this process: at most one connection to the control database beyond the process's
   * fixed ones (02-architecture §7 «Connection»). Another meanwhile is refused at once (`importing`, to
   * retry), not queued: finishing may wait for a database's drop. Released however `fn` ends. A
   * hold lost meanwhile (`ImportHoldLost`) is answered `importing` too. Finishing waits for the
   * tenant's uses to drain, as any `exclusive` does, with no time limit of its own.
   */
  async #finishGated<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#finishing) {
      throw new TenantPoolError(
        "importing",
        "another tenant's import is being finished in this process",
      );
    }
    this.#finishing = true;
    try {
      return await fn();
    } catch (e) {
      // The lock went while finishing (02-architecture §8 «The hold across processes»): this use stops there and
      // is answered as one meeting an import, to retry; whoever holds the lock now finishes it.
      if (e instanceof ImportHoldLost) {
        throw new TenantPoolError("importing", "the tenant is being imported into");
      }
      throw e;
    } finally {
      this.#finishing = false;
    }
  }

  /**
   * An import whose process ended, finished on the tenant's storage: the anchor's marker taken up
   * (before the swap: the staging database dropped, the seal lifted, the marker cleared; after it:
   * ⑥ done), a staging database left with no marker dropped, and the seal lifted in any case, so
   * that no sealed storage stays with no holder to lift it.
   */
  async #finishAbandoned(tenant: TenantId, entry: TenantEntry, hold: ImportHold): Promise<void> {
    await finishAbandonedImport({
      open: () => this.#openStore(tenant, entry.ref),
      discardStaging: this.options.discardStaging,
      tenant,
      entry,
      hold,
    });
  }

  /**
   * The tenant's storage opened, as the backend opens it (a storage format upgrade included): every
   * opening of the pool goes through here. Refused with the failure's error while an upgrade that
   * failed waits out its back-off; an upgrade that fails is remembered, its back-off doubled from
   * the last; an opening that succeeds forgets the tenant.
   */
  async #openStore(tenant: TenantId, ref: TenantEntry["ref"]): Promise<TenantStore> {
    const refused = this.#backingOff(tenant, ref);
    if (refused !== undefined) throw refused.error;
    try {
      const store = await this.options.backend.open(ref, {});
      const told = this.options.onAppended;
      if (told !== undefined) store.listen?.((heads) => told(tenant, heads));
      this.#upgradeFailed.delete(tenant);
      return store;
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === "upgrade_failed") {
        // Doubled from the last failure of the same storage; another storage starts again.
        const last = this.#upgradeFailed.get(tenant);
        const delayMs = nextRetryDelay(
          last !== undefined && sameRef(last.ref, ref) ? last.delayMs : null,
        );
        const failedAt = this.#now();
        this.#upgradeFailed.set(tenant, {
          error: e,
          ref,
          delayMs,
          failedAt,
          nextAt: new Date(Date.parse(failedAt) + delayMs).toISOString(),
          told: false,
        });
      }
      throw e;
    }
  }

  /**
   * The tenant's failed upgrade while its back-off has not passed, told once a wait; else none.
   * With the storage the directory names now (when known): a failure of another one is forgotten.
   */
  #backingOff(tenant: TenantId, ref: TenantEntry["ref"] | undefined): UpgradeFailure | undefined {
    const f = this.#upgradeFailed.get(tenant);
    if (f === undefined) return undefined;
    if (ref !== undefined && !sameRef(f.ref, ref)) {
      this.#upgradeFailed.delete(tenant);
      return undefined;
    }
    const now = Date.parse(this.#now());
    if (now >= Date.parse(f.nextAt) || now < Date.parse(f.failedAt)) return undefined;
    if (!f.told) {
      f.told = true;
      try {
        this.options.onUpgradeBackoff?.(tenant, { error: f.error, ref: f.ref, nextAt: f.nextAt });
      } catch {
        // A report that fails is not the pool's failure.
      }
    }
    return f;
  }

  async #open(
    tenant: TenantId,
    /** Opened again once already: the directory named another database under the holder lock. */
    again = false,
  ): Promise<OpenTenant & { readonly ref: TenantEntry["ref"] }> {
    const { control } = this.options;
    const entry = await control.tenant(tenant);
    if (entry === undefined) throw new TenantPoolError("unknown_tenant", "no such tenant");
    if (entry.deletion?.state === "purging") {
      throw new TenantPoolError("tenant_deleting", "the tenant is being deleted");
    }
    // Frozen (a revocation's use, the only one that gets here then): opened to serve it, with none
    // of what an opening carries out for the tenant (due deletions, a migration left started, the
    // residue clean-up, expired records); the first use after a withdrawal opens it again.
    const frozen = isFrozen(entry);
    // An import began since the use looked (its holder settled there): it holds the tenant, and
    // what the opening would take up or drop is its own.
    if (entry.importHolder !== undefined && this.options.holders !== undefined) {
      throw new TenantPoolError("importing", "the tenant is being imported into");
    }
    if (entry.state !== "active") {
      throw new TenantPoolError("tenant_creating", "the tenant's creation is not finished");
    }
    const staging = entry.staging;
    const discard = async () => {
      if (staging !== undefined) await this.options.discardStaging(tenant, staging);
    };
    await this.options.discardScratch(tenant).catch((e) => this.#reportScratchDiscard(tenant, e));
    const store = await this.#openStore(tenant, entry.ref).catch((e: unknown) => {
      // Past the database's max_connections: as full as a pool with no place (the error carries
      // the backend's code and SQLSTATE; this package does not depend on the backend's error class).
      const { code, sqlState } = (e ?? {}) as { code?: unknown; sqlState?: unknown };
      if (code === "connection_failed" && sqlState === TOO_MANY_CONNECTIONS) {
        this.#reportFull(tenant, "database");
        throw new TenantPoolError("pool_full", "the database has no connection to give");
      }
      // Not reached now (the database restarting, the network): a retry later, no internal error.
      if (code === "connection_failed") {
        throw new TenantPoolError("open_failed", "the tenant's database could not be reached");
      }
      throw e;
    });
    try {
      const tail = await store.read((tx) => readTail(tx));
      const holders = this.options.holders;
      let decision: OpenTenantDecision;
      if (holders === undefined) {
        decision = await this.#takeUp(tenant, store, tail?.seq ?? 0, staging, discard);
      } else {
        // Across processes, what the opening would take up or lift may be a live import's: one
        // that began after the row above was read. Nothing to take up and nothing sealed, the
        // opening changes nothing; else it takes the holder lock first, and looks at the row again
        // under it (02-architecture §8 «The hold across processes»).
        const a = await control.anchors.read(tenant);
        const sealedNow = store.unseal !== undefined && (await sealed(store));
        if (a.importInProgress === undefined && !sealedNow) {
          decision = await openTenant({
            importInProgress: undefined,
            importEventInLog: undefined,
            restoreInProgress: a.restoreInProgress,
            // Read after the anchor: another process's revocation or change of range advances the
            // high water as it commits, so an end read before the anchor may be below a mark that
            // is not ahead of the log.
            logEnd: await logEndOf(store),
            highWater: a.highWater,
          });
          // A staging database recorded with no marker, dropped with no lock: safe because its name
          // is the one the row above gave, which carries its import's ID, so no later import's
          // staging database has it; and forgetting it is a compare-and-set (`forgetStaging`), so a
          // later import's record, written meanwhile, stays.
          if (staging !== undefined) await discard().catch((e) => this.#reportDiscard(tenant, e));
        } else {
          const taken = await this.#finishGated(async () => {
            const hold = await holders.take(tenant);
            if (hold === undefined) {
              throw new TenantPoolError("importing", "the tenant is being imported into");
            }
            try {
              const now = await control.tenant(tenant);
              if (now?.importHolder !== undefined) {
                throw new TenantPoolError("importing", "the tenant is being imported into");
              }
              if (now === undefined || !sameRef(now.ref, entry.ref)) {
                // An import finished meanwhile: the database opened is not the tenant's any more.
                if (again || now === undefined) {
                  throw new TenantPoolError("importing", "the tenant is being imported into");
                }
                return "reopen" as const;
              }
              const nowStaging = now.staging;
              return await this.#takeUp(
                tenant,
                store,
                tail?.seq ?? 0,
                nowStaging,
                async () => {
                  if (nowStaging !== undefined) {
                    await this.options.discardStaging(tenant, nowStaging);
                  }
                },
                hold,
              );
            } finally {
              await hold.release();
            }
          });
          if (taken === "reopen") {
            // Opened again outside the gate and the lock: the opening takes them afresh.
            await store.close().catch(() => {});
            return await this.#open(tenant, true);
          }
          decision = taken;
        }
      }
      if (tail === undefined) throw new TenantPoolError("tenant_empty", "the tenant has no events");
      if (decision.kind !== "serve") {
        // An import's decision again, after it was taken up, is a marker that stayed.
        const what = decision.kind === "not_implemented" ? decision.what : "import_in_progress";
        throw new TenantPoolError(what, `the tenant does not serve: ${what}`);
      }
      // `openTenant` step 4: the control plane's deletion registry reconciled with the log, before
      // the tenant serves, as in the local mode; step 5 below.
      // Only a registry the log cannot have reached stops the tenant; an error of the reconciling
      // itself is reported and the tenant serves (nothing reads the registry to erase yet).
      const registry = await reconcileDeletionRegistry({
        store,
        anchor: control.anchors,
        tenant,
      }).catch((e: unknown) => {
        try {
          (this.options.onRegistryDeferred ?? reportRegistryToStderr)(tenant, e);
        } catch {
          // A report that fails is not the pool's failure.
        }
        return undefined;
      });
      if (registry?.kind === "log_behind_registry") {
        const what = mismatchesText(registry.mismatches);
        throw new TenantPoolError(
          "log_behind_deletion_registry",
          `the tenant does not serve: its deletion registry has what its log cannot have reached: ${what}`,
        );
      }
      // What cancellations of earlier releases left on rows, put right as in the local mode. Not in a
      // frozen tenant: it is opened again if its deletion is withdrawn.
      const rows = frozen ? { failed: [] } : await repairLeftovers(store);
      for (const f of rows.failed) {
        try {
          (this.options.onRowNotRepaired ?? reportRowToStderr)(
            tenant,
            f.id,
            f.error === undefined ? "differs" : codeOf(f.error),
          );
        } catch {
          // A report that fails is not the pool's failure.
        }
      }
      // `openTenant` step 5: the deletions that fell due, carried out before the tenant serves, as
      // in the local mode. Each is checked again under the tenant's write lock, so another process
      // carrying out the same one at the same time does it once.
      let executed: Parameters<ResidueRunner["afterDue"]>[1] = { executed: [] };
      if (registry !== undefined && !frozen) {
        const due = await runDueDeletions(store, control.anchors, {
          tenant,
          now: this.#now(),
        }).catch((e: unknown) => ({
          executed: [],
          failed: [{ id: "", reason: "error" as const, error: e }],
        }));
        for (const f of due.failed) {
          try {
            (this.options.onDeletionDeferred ?? reportDeletionToStderr)(
              tenant,
              f.id,
              f.reason,
              deferredCode(f.error),
            );
          } catch {
            // A report that fails is not the pool's failure.
          }
        }
        if ("highWaterError" in due)
          this.#report(tenant, "high_water_not_advanced", due.highWaterError);
        executed = due;
      }
      // A migration a crash left started: built and switched, or its failure recorded, before the
      // tenant serves (08-schema-migration «Failure and crash»). Its write transactions take the tenant's
      // write lock, not a lock of their own.
      for (const r of frozen ? [] : await resumeMigrations(store, { now: this.#now() }))
        if (r.outcome === "deferred" || r.outcome === "failed") this.#reportMigration(tenant, r);
      // The application-layer storage (02-architecture §8 «Application-layer storage»): made, or
      // upgraded, under the tenant's write lock, before the tenant serves.
      // Storage that cannot be opened (its role dropped or no longer settable, a format this
      // version does not take): told, and the tenant serves the kernel all the same; only the
      // operations that use it are refused (`unavailable`). A transient failure is tried once more.
      // The role statements run as, read first: restricted SQL runs only as it (02-architecture §8).
      const role = await store.read((tx) => currentRole(tx));
      // The role restricted SQL's statements run as, with what it may read (./sql-role.ts).
      const sqlRole = this.options.sqlRole ?? DEFAULT_SQL_ROLE;
      const reading = await openSqlRole(store, sqlRole);
      try {
        if (!this.#sqlRoleTold.has(reading.enabled)) {
          this.#sqlRoleTold.add(reading.enabled);
          this.options.onSqlRole?.(tenant, reading);
        }
      } catch {
        // A report that fails is not the pool's failure.
      }
      const reader = reading.enabled
        ? {
            role: sqlRole,
            onMissing: (tables: number | undefined) => {
              try {
                this.#missingGrants.tell(tenant, tables);
              } catch {
                // A report that fails is not the statement's failure.
              }
            },
          }
        : undefined;
      // The storage itself grants by it, in the transactions making tables.
      noteSqlReader(store, reader);
      const app = await openAppStorageOf(store, {
        mode: "server",
        role: this.options.appRole ?? DEFAULT_APP_ROLE,
      });
      try {
        if (app instanceof AppStorageUnavailable)
          this.options.onAppStorageUnavailable?.(tenant, app);
        else if (layerToTell(app, this.#appCouldTold.has(tenant))) {
          if (app.could !== undefined) this.#appCouldTold.add(tenant);
          this.options.onAppStorage?.(tenant, app);
        }
      } catch {
        // A report that fails is not the pool's failure.
      }
      // The Artifact deletion register settled with that storage, before the tenant serves
      // (12-artifacts/04-lifecycle §2 «When a tenant is opened»): after a restore or an import, the
      // Artifacts deleted since deleted again.
      // Not while the storage cannot be opened: nothing there is served, and the restore count not
      // yet settled is settled at an opening that can.
      // The register is read all the same: one that cannot be read stops the opening.
      if (control.artifactRegister !== undefined && app instanceof AppStorageUnavailable)
        await control.artifactRegister.read(tenant);
      else if (control.artifactRegister !== undefined) {
        const settled = await settleArtifactRegister({
          store,
          register: control.artifactRegister,
          tenant,
          restoreCount: (await control.anchors.read(tenant)).restoreCount,
          role: this.options.appRole ?? DEFAULT_APP_ROLE,
        });
        if (settled.kind === "reconciled")
          for (const artifact of settled.deletedAgain) {
            try {
              this.options.onArtifactDeletedAgain?.(tenant, artifact);
            } catch {
              // A report that fails is not the pool's failure.
            }
          }
      }
      // The idempotency records that expired while the tenant was closed (./artifact-requests.ts).
      if (!frozen && !(app instanceof AppStorageUnavailable))
        await cleanUpArtifactRequests(
          store,
          this.options.appRole ?? DEFAULT_APP_ROLE,
          this.#now(),
          (e) => this.#requestsCleanupFailed(tenant, e),
        ).then(() => this.#tidyShares(tenant, store));
      const slot = this.#slot(tenant);
      slot.frozen = frozen;
      // One storage object for as long as the tenant is open: what the kernel keeps by storage
      // (the read buffer, the restore count) stays with it.
      // A refusal noted only while this storage is the one lent: a use still on an earlier opening's
      // storage marks nothing of the opening after it.
      const lent: TenantStore =
        holders === undefined
          ? store
          : watchingSeal(store, () => {
              if (slot.lent?.store === lent) slot.sealedSeen = true;
            });
      noteSessionRole(lent, role);
      noteSqlReader(lent, reader);
      // The residue clean-up after the tombstones this opening put, or one not done before tried
      // again on opening (02-architecture §7 «Physical erasure on time»). Not waited for: its use of the
      // tenant waits for this opening to end.
      if (!frozen) void this.options.residue?.opened(tenant, executed);
      return {
        tenant,
        owner: entry.owner,
        store: lent,
        anchor: control.anchors,
        ref: entry.ref,
        app,
        ...(this.options.residue !== undefined
          ? {
              afterTombstones: (due: Parameters<ResidueRunner["afterDue"]>[1]) =>
                void this.options.residue?.afterDue(tenant, due),
            }
          : {}),
      };
    } catch (e) {
      await store.close().catch(() => {});
      throw e;
    }
  }

  /**
   * The opening's re-entry on `store` (§8 «Re-entry»): an import a crash or a failure left taken up, a
   * staging database with no marker discarded, and a seal no import accounts for lifted. In the
   * server mode, only under the holder lock, with no holder's mark in the row read under it.
   */
  async #takeUp(
    tenant: TenantId,
    store: TenantStore,
    logEnd: number,
    staging: string | undefined,
    discard: () => Promise<void>,
    /** The holder lock this opening holds (the server mode): its writes and lifts go through it. */
    hold?: ImportHold,
  ): Promise<OpenTenantDecision> {
    const { decision, taken } = await takeUpImport({
      store,
      anchors: hold?.anchors ?? this.options.control.anchors,
      tenant,
      discardStaging: discard,
      ...(hold !== undefined ? { confirm: () => hold.confirm() } : {}),
    });
    if (taken !== "aborted" && staging !== undefined) {
      // No marker (any more): left by a crash before ④, or the database a swap replaced (see the
      // top of this file). No import holds the tenant either: in the server mode the holder's
      // mark was looked at under its lock, so this is no live import's staging database (§8).
      await discard().catch((e) => this.#reportDiscard(tenant, e));
    }
    // A seal no import accounts for: no holder's mark and no anchor marker (taken up above). An
    // import whose hold was lost right after its confirmation may still have sealed; nothing
    // else would lift it, and every write would be refused for good.
    // Lifted by the ID read from it, after confirming the hold: one written since by a later import
    // records another ID and stays.
    const orphan = logEnd > 0 && decision.kind === "serve" ? await sealValue(store) : undefined;
    if (orphan !== undefined && store.unseal !== undefined) {
      await hold?.confirm();
      await store.unseal(orphan);
      this.options.onSealLifted?.(tenant);
    }
    return decision;
  }
}

/**
 * `store` with a write refused as sealed told to `seen` before the refusal goes on, at the storage
 * itself (as it flips `usable`): a use that catches the refusal and answers it its own way (an MCP
 * tool call's result) cannot keep the open tenant from being opened again.
 */
function watchingSeal(store: TenantStore, seen: () => void): TenantStore {
  return new Proxy(store, {
    get(t, k) {
      if (k === "write") {
        return async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
          try {
            return await t.write(fn);
          } catch (e) {
            if (storageRefusal(e) === "tenant_sealed") seen();
            throw e;
          }
        };
      }
      const v = Reflect.get(t, k, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
}

/**
 * The import ID the storage's seal records (`meta`'s `sealed`, written by ④ of an import); none
 * when it is not sealed, or cannot be (PGlite: no `unseal`).
 */
async function sealValue(store: TenantStore): Promise<string | undefined> {
  if (store.unseal === undefined) return undefined;
  const r = await store.read((tx) =>
    tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [META_KEYS.sealed]),
  );
  return r.rows[0]?.value;
}

/** Whether the storage holds a seal. */
async function sealed(store: TenantStore): Promise<boolean> {
  return (await sealValue(store)) !== undefined;
}

/**
 * Takes up an import a crash or a failure left (02-architecture §8 «Re-entry»), as the kernel's
 * `openTenant` decides it, on the tenant's storage as the directory routes it now: with the
 * anchor's import marker and the import's event in the log, the import is finished
 * (`finishImport`); with the marker and no event, the staging database is discarded
 * (`discardStaging`; its failure is `staging_not_discarded`) and the marker cleared
 * (`abortImportOnOpen`). Returns the decision taken again, and what was done: once `finished`, the
 * staging database the directory names is the one the swap replaced. The pool's opening and the
 * server mode's import both run it before anything else.
 */
export async function takeUpImport(o: {
  readonly store: TenantStore;
  readonly anchors: AnchorStore;
  readonly tenant: TenantId;
  readonly discardStaging: () => Promise<void>;
  /**
   * Asked before a seal is lifted (a holder's `confirm`): the lift happens only while the caller
   * still holds the tenant. Absent: no hold to confirm (one process, or a test's).
   */
  readonly confirm?: () => Promise<void>;
}): Promise<{ decision: OpenTenantDecision; taken?: "finished" | "aborted" }> {
  const decide = async () => {
    const a = await o.anchors.read(o.tenant);
    return openTenant({
      importInProgress: a.importInProgress,
      importEventInLog:
        a.importInProgress === undefined
          ? undefined
          : await o.store.read((tx) => importEventInLog(tx)),
      restoreInProgress: a.restoreInProgress,
      // Read after the anchor, never before it: another process's revocation or change of range
      // advances the high water as it commits (03-deletion «Connection state»), and a mark read first is
      // never above an end read after it.
      logEnd: await logEndOf(o.store),
      highWater: a.highWater,
    });
  };
  const decision = await decide();
  if (decision.kind === "import_finish") {
    await finishImport({
      store: o.store,
      anchor: o.anchors,
      tenant: o.tenant,
      importId: decision.importId,
    });
    return { decision: await decide(), taken: "finished" };
  }
  if (decision.kind === "import_abort") {
    await abortImportOnOpen({
      anchor: o.anchors,
      tenant: o.tenant,
      importId: decision.importId,
      discardStaging: async () => {
        try {
          await o.discardStaging();
        } catch (e) {
          throw new TenantPoolError(
            "staging_not_discarded",
            `an import's staging database was not discarded: ${codeOf(e)}`,
          );
        }
      },
      // The seal ④ wrote (the server mode), lifted before the marker is cleared: only that import's,
      // and only while the caller still holds the tenant.
      ...(o.store.unseal !== undefined
        ? {
            unseal: async () => {
              await o.confirm?.();
              await o.store.unseal?.(decision.importId);
            },
          }
        : {}),
    });
    return { decision: await decide(), taken: "aborted" };
  }
  return { decision };
}

/** The `seq` of the last event of a tenant's log; 0 for an empty one. */
export async function logEndOf(store: TenantStore): Promise<number> {
  return (await store.read((tx) => readTail(tx)))?.seq ?? 0;
}

/**
 * The deletions a tenant does not serve for (`log_behind_deletion_registry`), as the refusal names
 * them: each its ID, for a whole slot's deletion its slot, and the registry's state and the log's.
 * IDs and states only: no slot name.
 */
export function mismatchesText(
  ms: readonly {
    readonly deletion: string;
    readonly registry: string;
    readonly log: string;
    readonly kind: string;
    readonly slotId?: string;
  }[],
): string {
  return ms
    .map(
      (m) =>
        `${m.deletion} (${m.kind === "slot" ? `whole slot ${m.slotId ?? "?"}, ` : ""}registry ${m.registry}, log ${m.log})`,
    )
    .join(", ");
}

/**
 * An import whose process ended, finished on the tenant's storage under its holder lock (`hold`):
 * the anchor's marker taken up (before the swap: the staging database dropped, the seal lifted, the
 * marker cleared; after it: ⑥ done), a staging database left with no marker dropped, and the seal
 * lifted in any case, so that no sealed storage stays with no holder to lift it. The caller clears
 * the mark after it. A use of the pool finishes one so (02-architecture §8 «The hold across
 * processes»), and so does a whole tenant's deletion that finds the mark as it starts (§9 «Deleting
 * a whole tenant (server mode)»). `open` opens the tenant's storage (`entry.ref`).
 */
export async function finishAbandonedImport(o: {
  readonly open: () => Promise<TenantStore>;
  readonly discardStaging: TenantPoolOptions["discardStaging"];
  readonly tenant: TenantId;
  readonly entry: TenantEntry;
  readonly hold: ImportHold;
}): Promise<void> {
  const store = await o.open();
  try {
    const discard = async () => {
      if (o.entry.staging !== undefined) await o.discardStaging(o.tenant, o.entry.staging);
    };
    // The anchor's markers written through the hold, and every seal lifted after confirming it:
    // a finisher whose lock went meanwhile touches no later import's marker or seal.
    const { taken } = await takeUpImport({
      store,
      anchors: o.hold.anchors,
      tenant: o.tenant,
      discardStaging: discard,
      confirm: () => o.hold.confirm(),
    });
    if (taken !== "aborted") await discard();
    // A seal left: the finished import's, or one whose hold was lost before its seal landed.
    // Read, then confirmed (the read was made while the lock was held), then lifted by the ID
    // read: a later import's seal, written since, records another ID and stays.
    const left = await sealValue(store);
    if (left !== undefined) {
      await o.hold.confirm();
      await store.unseal?.(left);
    }
  } finally {
    await store.close().catch(() => {});
  }
}
