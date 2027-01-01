// The local mode's one tenant, opened when the service starts and kept open while it runs
// (docs/zh-CN/spec/02-architecture.md §5 «Control-plane storage», §7 process model, §8 tenant storage and anchor
// storage).
//
// Opening: read `control/tenant.json` for the tenant ID, drop a `log.reconcile` scratch storage a
// crash left (`<home>/tmp/reconcile/<tenant>`), open the anchor store (`control/anchor.json`)
// and the tenant storage (the caller's backend, without `create`), read the anchor and the log's
// end, and decide with the kernel's `openTenant` steps 1–3 whether the tenant serves. Reconciling
// deletion entries and running tasks that fell due come later (their place is marked below).
//
// Closing: move the high water up to the log's end (§8: before closing the tenant), then close the
// storage.
//
// The store is opened once per process and not reopened on any request path: reopening the
// database's Wasm instance in a long-running process is what the process model avoids (§7).

import { dirname } from "node:path";
import type {
  AnchorStore,
  RegistryMismatch,
  RestorePoint,
  TenantStore,
} from "@fluxvita/saveslot-kernel";
import {
  abortImportOnOpen,
  createOpsContext,
  currentRole,
  entriesLeftBehind,
  finishImport,
  flushReads,
  type InternalOperation,
  importEventInLog,
  type MigrationStepTesting,
  noteSessionRole,
  type OpsContext,
  openTenant,
  readTail,
  reconcileDeletionRegistry,
  repairLeftovers,
  restorePoint,
  resumeMigrations,
  runDueDeletions,
  valuesLeftBehind,
} from "@fluxvita/saveslot-kernel";
import { AppStorageUnavailable, DEFAULT_APP_ROLE, openAppStorageOf } from "./app-storage.ts";
import type { ArtifactRegister } from "./artifact-register.ts";
import { artifactRegisterFile, FileArtifactRegister } from "./artifact-register-file.ts";
import { cleanUpArtifactRequests } from "./artifact-requests.ts";
import { settleArtifactRegister } from "./artifact-settle.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import { deferredCode } from "./deletion-deferred.ts";
import {
  type LocalBackupOptions,
  type LocalStorageBackend,
  localBackupBeforeUpgrade,
  type StrayFilesOf,
} from "./local-backup.ts";
import {
  controlDir as controlDirOf,
  LocalControlPlane,
  LocalTenantError,
  type LocalTenantFailure,
  type TenantDirectory,
} from "./local-control-plane.ts";
import {
  discardLocalStaging,
  fsyncDirectory,
  removeImportLeftovers,
  repairLocalSwap,
} from "./local-import.ts";
import { discardLocalScratch } from "./reconcile.ts";

// The local control plane's files and their reading, kept importable from here.
export {
  anchorFile,
  controlDir,
  LocalControlPlane,
  LocalTenantError,
  type LocalTenantFailure,
  readTenantDirectory,
  type TenantDirectory,
  tenantFile,
} from "./local-control-plane.ts";

/** The open local tenant. */
export interface LocalTenant {
  readonly tenant: TenantId;
  readonly user: UserId;
  readonly store: TenantStore;
  readonly anchor: AnchorStore;
  /** The data directory the tenant was opened from. */
  readonly dataDir: string;
  /**
   * The restore count and point when it was opened: an import or a restore opens the tenant again,
   * so a request that began before one sees another here when it is served.
   */
  readonly restorePoint: RestorePoint;
  /** Why its application-layer storage could not be opened; absent: it was. */
  readonly appUnavailable?: AppStorageUnavailable["reason"];
  /** The Artifact deletion register (`control/artifact-register.json`). */
  readonly artifactRegister?: ArtifactRegister;
}

export type OpenLocalTenantResult =
  | {
      readonly ok: true;
      readonly tenant: LocalTenant;
      /**
       * The deletions the opening's execution of due ones carried out (02-architecture
       * «Physical erasure on time»), each its tombstone's position: for the residue clean-up after them.
       */
      readonly executed: readonly { readonly id: string; readonly seq: number }[];
    }
  /** The storage is closed again; nothing of the tenant serves. */
  | {
      readonly ok: false;
      readonly failure: LocalTenantFailure;
      /**
       * `log_behind_deletion_registry`: each deletion whose registry entry and log normal running
       * cannot have left so, with both states. IDs and states only.
       */
      readonly mismatches?: readonly RegistryMismatch[];
    };

/**
 * Opens the local tenant, in the data directory the tenant directory records, and decides whether
 * it serves. The storage is opened without `create`: a data directory that is gone, or holds no
 * storage, stops the service (`store_not_found`, thrown as the backend throws it) and nothing is
 * made in its place; storage without the tenant's genesis stops it as `tenant_empty`. Other errors
 * of the storage itself (locked, another format version, durability not applied) are thrown as
 * the backend throws them.
 */
const reportAppStorageToStderr = (why: AppStorageUnavailable): void => {
  console.error(
    `saveslot: app_storage_unavailable: ${why.reason}${why.sqlState !== undefined ? ` (${why.sqlState})` : ""}`,
  );
};

const reportMigrationToStderr = (migration: string, sqlState: string | undefined): void => {
  console.error(
    `saveslot: migration_deferred: ${migration}${sqlState !== undefined ? ` (${sqlState})` : ""}`,
  );
};

const reportArtifactDeletedAgainToStderr = (artifact: string): void => {
  console.error(`saveslot: artifact_deleted_again: ${artifact}`);
};

/** The idempotency records' clean-up failed: the error's code or name only. */
const reportRequestsCleanupToStderr = (error: unknown): void => {
  const code = (error as { code?: unknown } | null)?.code;
  const name = typeof code === "string" ? code : error instanceof Error ? error.name : "error";
  console.error(`saveslot: artifact_requests_cleanup_failed: ${name}`);
};

/** The deletion registry not reconciled on opening, for an error of its own: its code only. */
const reportRegistryToStderr = (code: string): void => {
  console.error(`saveslot: deletion_registry_deferred: ${code}`);
};

const reportDeletionToStderr = (deletion: string, reason: string, code?: string): void => {
  console.error(
    `saveslot: deletion_overdue: ${deletion} ${reason}${code === undefined ? "" : ` (${code})`}`,
  );
};

const reportRowToStderr = (row: string, code: string): void => {
  console.error(`saveslot: row_not_repaired: ${row} ${code}`);
};

/** An error's code for a report: its own `code`, or its name. Never its message. */
const errorCode = (e: unknown): string => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : e instanceof Error ? e.name : "unknown";
};

/** A migration whose build failed on opening, with what failed: IDs and the kind, no value. */
const reportMigrationFailedToStderr = (migration: string, detail: string | undefined): void => {
  console.error(
    `saveslot: migration_failed: ${migration}${detail !== undefined ? `: ${detail}` : ""}`,
  );
};

export async function openLocalTenant(o: {
  readonly home: string;
  readonly backend: LocalStorageBackend;
  /**
   * The backup before a format upgrade (local-backup.ts): made unless `skip`; what it does goes to
   * `onEvent`.
   */
  readonly backup?: Omit<LocalBackupOptions, "home">;
  /**
   * Told, at the open, of the files in the data directory that belong to no relation
   * (02-architecture §8 «Files left by a crash or a full disk in local mode»; undefined when they could not be compared)
   * and of the open's owner token, before an upgrade's backup and space check.
   */
  readonly onStrayFiles?: (stray: StrayFilesOf | undefined, owner: string) => void | Promise<void>;
  /** Told when an import's leftover next to the data directory could not be removed. */
  readonly onLeftover?: (path: string, error: unknown) => void;
  /** @internal Tests only: fsyncs a directory (`fsyncDirectory` otherwise). */
  readonly fsyncDir?: (path: string) => void;
  /**
   * The clock a migration resumed on opening records its events at, and the deletions due on
   * opening are judged and carried out by (the system clock otherwise).
   */
  readonly now?: () => string;
  /**
   * Told when a migration a crash left started could not be taken up on opening, for an error that
   * is not the build failing: its ID and SQLSTATE, no error text. The tenant serves on its earlier
   * version; the next opening tries again. Standard error otherwise.
   */
  readonly onMigrationDeferred?: (migration: string, sqlState: string | undefined) => void;
  /** Told when the application-layer storage could not be opened: why. Standard error otherwise. */
  readonly onAppStorageUnavailable?: (why: AppStorageUnavailable) => void;
  /**
   * Told of an Artifact the deletion register has as deleted, found in storage and deleted again
   * (the data directory replaced by an earlier one unnoticed): its ID. Standard error otherwise.
   */
  readonly onArtifactDeletedAgain?: (artifact: string) => void;
  /**
   * Told when the clean-up of expired Artifact idempotency records on opening failed
   * (./artifact-requests.ts): the error. The tenant serves all the same. Standard error otherwise.
   */
  readonly onRequestsCleanupFailed?: (error: unknown) => void;
  /**
   * Told when reconciling the deletion registry on opening met an error of its own: its code. The
   * tenant serves all the same; the next opening reconciles again. Standard error otherwise.
   */
  readonly onRegistryDeferred?: (code: string) => void;
  /**
   * Told when a deletion due on opening was not carried out (02-architecture «Physical erasure on time»: it stays
   * pending, overdue, and is tried again): its ID and why (`registry_mismatch`, `error`). The
   * tenant serves all the same. Standard error otherwise.
   */
  readonly onDeletionDeferred?: (deletion: string, reason: string, code?: string) => void;
  /**
   * Told when what a cancellation of an earlier release left on a row could not be put right on
   * opening (03-deletion «Cancelling a deletion and the grace period»): the row's or entity's ID (empty: the
   * looking itself failed) and an error's code, `differs` without one. The tenant serves all the
   * same; the next opening tries again. Standard error otherwise.
   */
  readonly onRowNotRepaired?: (row: string, code: string) => void;
  /**
   * Told when a deletion was carried out on opening and the high water mark could not be advanced
   * after it (the close advances it).
   */
  readonly onHighWaterError?: (error: unknown) => void;
  /** A migration whose build failed on opening (08 «Failure and crash»: the detail is in the service log). */
  readonly onMigrationFailed?: (migration: string, detail: string | undefined) => void;
  /** @internal Tests only: failures injected into a migration taken up on opening. */
  readonly migrationTesting?: MigrationStepTesting;
}): Promise<OpenLocalTenantResult> {
  const fsyncDir = o.fsyncDir ?? fsyncDirectory;
  const control = new LocalControlPlane(o.home);
  let dir: TenantDirectory;
  try {
    dir = await control.directory();
  } catch (e) {
    if (e instanceof LocalTenantError) return { ok: false, failure: e.code };
    throw e;
  }
  const anchor = control.anchors;
  // Killed between an import's two renames: the second one finished first (local-import.ts).
  repairLocalSwap(dir.dataDir, (await anchor.read(dir.tenant)).importInProgress, fsyncDir);
  const store = await o.backend.open(
    { kind: "pglite", dir: dir.dataDir },
    {
      beforeUpgrade: localBackupBeforeUpgrade({ ...o.backup, home: o.home }),
      ...(o.onStrayFiles !== undefined ? { onStrayFiles: o.onStrayFiles } : {}),
    },
  );
  try {
    // A `log.reconcile` scratch storage a crash left (02-architecture §3). Only once the store is
    // open, so this process holds the home's one writer: another process opening the same home is
    // refused there, and never deletes the scratch storage from under a run of the one that holds
    // it. No run is going on in this process yet.
    await discardLocalScratch(o.home, dir.tenant);
    const [tail, first] = await Promise.all([
      store.read((tx) => readTail(tx)),
      anchor.read(dir.tenant),
    ]);
    if (tail === undefined) {
      await store.close();
      return { ok: false, failure: "tenant_empty" };
    }
    let a = first;
    // The import's re-entry (§8 «Re-entry»): with its event in the log the swap happened, and the
    // import is finished; without it, the staging directory goes and the marker is cleared.
    if (a.importInProgress !== undefined) {
      const importId = a.importInProgress;
      const decision = await openTenant({
        importInProgress: importId,
        importEventInLog: await store.read((tx) => importEventInLog(tx)),
        restoreInProgress: a.restoreInProgress,
        logEnd: tail.seq,
        highWater: a.highWater,
      });
      if (decision.kind === "import_finish") {
        // The swap's renames durable before ⑥ (§8), whether this opening renamed or the import
        // was stopped after its renames and before its own fsync.
        fsyncDir(dirname(dir.dataDir));
        await finishImport({ store, anchor, tenant: dir.tenant, importId });
      } else if (decision.kind === "import_abort") {
        await abortImportOnOpen({
          anchor,
          tenant: dir.tenant,
          importId,
          discardStaging: async () => discardLocalStaging(dir.dataDir, importId),
        });
      }
      a = await anchor.read(dir.tenant);
    }
    const end = (await store.read((tx) => readTail(tx)))?.seq ?? tail.seq;
    const decision = await openTenant({
      importInProgress: a.importInProgress,
      restoreInProgress: a.restoreInProgress,
      logEnd: end,
      highWater: a.highWater,
    });
    if (decision.kind !== "serve") {
      await store.close();
      return {
        ok: false,
        failure: decision.kind === "not_implemented" ? decision.what : "import_in_progress",
      };
    }
    // What imports left next to the data directory, now that none is in progress.
    removeImportLeftovers(dir.dataDir, undefined, o.onLeftover);
    // `openTenant` step 4: the deletion registry reconciled with the log, before the tenant
    // serves; step 5 below.
    // Only a registry the log cannot have reached stops the tenant. An error of the reconciling
    // itself is reported and the tenant serves: nothing reads the registry to erase yet, and the
    // next opening reconciles again.
    const registry = await reconcileDeletionRegistry({ store, anchor, tenant: dir.tenant }).catch(
      (e: unknown) => {
        (o.onRegistryDeferred ?? reportRegistryToStderr)(errorCode(e));
        return undefined;
      },
    );
    if (registry?.kind === "log_behind_registry") {
      await store.close();
      return {
        ok: false,
        failure: "log_behind_deletion_registry",
        mismatches: registry.mismatches,
      };
    }
    // What cancellations of earlier releases left on rows, put right before those rows' deletions are
    // carried out and before the tenant serves. One that cannot be is reported.
    const rows = await repairLeftovers(store);
    for (const f of rows.failed)
      (o.onRowNotRepaired ?? reportRowToStderr)(
        f.id,
        f.error === undefined ? "differs" : errorCode(f.error),
      );
    // `openTenant` step 5: the deletions that fell due while nothing ran, carried out before the
    // tenant serves (02-architecture «When storage is opened, tasks that are already due are run first»). Only with the registry
    // reconciled: an entry it could not read is left to the next opening. One that fails stays
    // pending (overdue) and is reported; the tenant serves.
    let executed: readonly { readonly id: string; readonly seq: number }[] = [];
    if (registry !== undefined) {
      const due = await runDueDeletions(store, anchor, {
        tenant: dir.tenant,
        now: o.now?.() ?? new Date().toISOString(),
      }).catch((e: unknown) => ({
        executed: [],
        failed: [{ id: "", reason: "error" as const, error: e }],
      }));
      for (const f of due.failed)
        (o.onDeletionDeferred ?? reportDeletionToStderr)(f.id, f.reason, deferredCode(f.error));
      if ("highWaterError" in due) o.onHighWaterError?.(due.highWaterError);
      executed = due.executed;
    }
    // A migration a crash left started: built and switched, or its failure recorded, before the
    // tenant serves (08-schema-migration «Failure and crash»).
    for (const r of await resumeMigrations(store, {
      now: o.now?.() ?? new Date().toISOString(),
      ...(o.migrationTesting !== undefined ? { testing: o.migrationTesting } : {}),
    }))
      if (r.outcome === "deferred")
        (o.onMigrationDeferred ?? reportMigrationToStderr)(r.migration, r.sqlState);
      else if (r.outcome === "failed")
        (o.onMigrationFailed ?? reportMigrationFailedToStderr)(r.migration, r.detail);
    // The application-layer storage (02-architecture §8 «Application-layer storage»): made, or
    // upgraded, under the data directory's lock, before the tenant serves. Local mode has the
    // first layer only.
    // Storage that cannot be opened (a format this version does not take, say): told, and the
    // tenant serves all the same; only the operations that use it are refused.
    noteSessionRole(store, await store.read((tx) => currentRole(tx)));
    const app = await openAppStorageOf(store, { mode: "local", role: DEFAULT_APP_ROLE });
    if (app instanceof AppStorageUnavailable)
      (o.onAppStorageUnavailable ?? reportAppStorageToStderr)(app);
    const opened = !(app instanceof AppStorageUnavailable);
    // The Artifact deletion register (`control/artifact-register.json`) settled with it, before the
    // tenant serves (12-artifacts/04-lifecycle §2 «When a tenant is opened»). A register that
    // cannot be read stops the opening: rebuilt, it would forget deletions.
    // Not while the storage cannot be opened: nothing there is served, and the restore count not
    // yet settled is settled at an opening that can.
    // The file is read, and made when there is none, whether or not the storage opened: one that
    // cannot be read stops the opening all the same.
    const register = new FileArtifactRegister(artifactRegisterFile(controlDirOf(o.home)));
    await register.ensure();
    const settled = !opened
      ? undefined
      : await settleArtifactRegister({
          store,
          register,
          tenant: dir.tenant,
          restoreCount: (await anchor.read(dir.tenant)).restoreCount,
          role: DEFAULT_APP_ROLE,
        });
    if (settled?.kind === "reconciled")
      for (const a of settled.deletedAgain)
        (o.onArtifactDeletedAgain ?? reportArtifactDeletedAgainToStderr)(a);
    // The idempotency records that expired while the service was not running: cleaned first
    // (./artifact-requests.ts).
    if (opened)
      await cleanUpArtifactRequests(
        store,
        DEFAULT_APP_ROLE,
        o.now?.() ?? new Date().toISOString(),
        o.onRequestsCleanupFailed ?? reportRequestsCleanupToStderr,
      );
    const point = await store.read((tx) => restorePoint(tx));
    return {
      ok: true,
      tenant: {
        tenant: dir.tenant,
        user: dir.user,
        store,
        anchor,
        dataDir: dir.dataDir,
        restorePoint: point,
        ...(app instanceof AppStorageUnavailable ? { appUnavailable: app.reason } : {}),
        artifactRegister: register,
      },
      executed,
    };
  } catch (e) {
    await store.close().catch(() => {});
    throw e;
  }
}

/** The context of an operation the local user session calls, with the idempotency windows given. */
export function localUserContext(
  t: LocalTenant,
  o: {
    readonly now: string;
    readonly task?: string | null;
    readonly windows?: { readonly requestKey: number; readonly idempotencyKey: number };
  },
): OpsContext {
  return createOpsContext({
    tenant: t.tenant,
    actor: t.user,
    trigger: null,
    task: o.task ?? null,
    visibility: { kind: "all" },
    idempotency_window: o.windows?.requestKey ?? 86_400_000,
    idempotency_key_window: o.windows?.idempotencyKey ?? 86_400_000,
    now: o.now,
    confirmation: null,
  });
}

/** The context of a local internal operation: `system`, the task's name, the time given. */
function systemContext(
  t: Pick<LocalTenant, "tenant">,
  trigger: InternalOperation,
  now: string,
): OpsContext {
  return createOpsContext({
    tenant: t.tenant,
    actor: "system",
    trigger,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now,
    confirmation: null,
  });
}

/** The tenant's log end: the newest event's seq and recorded time; undefined for an empty log. */
export async function localLogEnd(
  t: LocalTenant,
): Promise<{ readonly seq: number; readonly at: string } | undefined> {
  const tail = await t.store.read((tx) => readTail(tx));
  return tail === undefined ? undefined : { seq: tail.seq, at: tail.at };
}

/**
 * Writes the tenant's buffered reads (the internal operation `flushReads`); how many were taken from
 * the buffer and stored, those already stored (and so not written again) included.
 */
export async function flushLocalReads(
  t: LocalTenant,
  now: string = new Date().toISOString(),
): Promise<number> {
  return (await flushReads(t.store, systemContext(t, "flushReads", now))).flushed;
}

/**
 * Carries out the deletions due by `now` (02-architecture «Background tasks»: the local service's timer;
 * the opening catches up the same way): ../../kernel ops/maintenance.ts `runDueDeletions`. Each is
 * checked again under the write lock, so the timer and an opening reaching the same deletion carry
 * it out once.
 */
export function runLocalDueDeletions(t: LocalTenant, now: string = new Date().toISOString()) {
  return runDueDeletions(t.store, t.anchor, { tenant: t.tenant, now });
}

/**
 * The entries deletions carried out before 0.5.0 left behind, over the tenant's whole log
 * (../../kernel delete/left-in-entries.ts): a read, for the local service's `/health`.
 */
export function localEntriesLeftBehind(t: Pick<LocalTenant, "store">) {
  return t.store.read((tx) => entriesLeftBehind(tx));
}

/** The copies of a value deletions carried out left behind, in the same way (`left-values.ts`). */
export function localValuesLeftBehind(t: Pick<LocalTenant, "store">) {
  return t.store.read((tx) => valuesLeftBehind(tx));
}

/**
 * Closes the tenant (`closeTenant`, 02-architecture §4): writes the buffered reads, moves the high
 * water up to the log's end, then closes the storage. Both first steps are best-effort (the high
 * water never decides whether a write succeeded, §8; a read lost is within the loss window, §7): a
 * failure is returned for the caller to log, and the storage closes regardless.
 */
export async function closeLocalTenant(
  // No data directory or restore point: a server tenant is closed here too (tenant-pool.ts).
  t: Pick<LocalTenant, "tenant" | "user" | "store" | "anchor">,
  now: string = new Date().toISOString(),
  o: {
    /**
     * False for a storage that is no longer the tenant's (the server mode: the database an
     * import's swap replaced): its log's end is not the tenant's, and the high water is not pushed
     * by it (02-architecture §8 «Format versions, export, import and restore»).
     */
    readonly advanceHighWater?: boolean;
    /**
     * The expired Artifact idempotency records cleaned up first (./artifact-requests.ts), as the
     * role given; a failure told to `onFailed`, and the close goes on. Absent: not (the tenant's
     * application-layer storage could not be opened).
     */
    readonly requests?: { readonly role: string; readonly onFailed: (error: unknown) => void };
  } = {},
): Promise<{ readsError?: unknown; highWaterError?: unknown }> {
  if (o.requests !== undefined)
    await cleanUpArtifactRequests(t.store, o.requests.role, now, o.requests.onFailed);
  let readsError: unknown;
  try {
    await flushReads(t.store, systemContext(t, "closeTenant", now));
  } catch (e) {
    readsError = e;
  }
  let highWaterError: unknown;
  try {
    if (o.advanceHighWater !== false) {
      const tail = await t.store.read((tx) => readTail(tx));
      if (tail !== undefined) await t.anchor.advanceHighWater(t.tenant, tail.seq);
    }
  } catch (e) {
    highWaterError = e;
  }
  await t.store.close();
  return {
    ...(readsError === undefined ? {} : { readsError }),
    ...(highWaterError === undefined ? {} : { highWaterError }),
  };
}

/** A read that touches the storage's worker: fails once the worker is gone. */
export async function probeLocalTenant(t: LocalTenant): Promise<void> {
  await t.store.read((tx) => tx.query("SELECT 1"));
}
