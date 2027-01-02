// A whole tenant's deletion (docs/zh-CN/spec/02-architecture.md §9 «Deleting a whole tenant (server mode)»): the
// deployment's action, not an operation of the contract. Previewed, started, withdrawn and asked
// about by the operator's command (06-cli §4.1 `server tenant delete`); carried out by each server
// process's scan once it is due, in steps that can be entered again (① to ④).
//
// The freeze is kept in two places with no transaction in common, the directory row and the
// tenant's `meta` (02-architecture §9 «Two records of the freeze»): written in an order such that any step failing leaves the
// deletion not carried out (`unconfirmed`), never a withdrawn deletion carried out.
//
// The control database's locks are taken in the order of 02-architecture §12 «Lock order»: the external login's
// account advisory lock, the account's row, the directory row, the web logins, the codes, the
// grants with their credentials and refresh tokens. The tenant's holder lock (§5 `tenants`) is
// outside that order: tried, never waited for.

import { createHash } from "node:crypto";
import {
  isHeld,
  META_KEYS,
  type ReadTx,
  randomCrockford,
  type StorageBackend,
  type TenantStore,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import { clearShareIndex } from "./artifact-share-index.ts";
import type {
  DeletionDeclared,
  DeletionWaiting,
  TenantDeletion,
  TenantEntry,
  TenantId,
  UnconfirmedReason,
  UserId,
} from "./control-plane.ts";
import { accountLockKey } from "./external-identity.ts";
import type { ImportHold, ImportHolders } from "./import-holders.ts";
import { clearInvitations, forgetAccepter } from "./invitation-tables.ts";
import {
  type ControlDb,
  TENANT_COLUMNS,
  type TenantRow,
  tenantEntry,
} from "./server-control-plane.ts";
import { finishAbandonedImport } from "./tenant-pool.ts";
import { tokenHash } from "./tokens.ts";

/** The longest grace period a deletion may be given: 21 days, in seconds (§9). */
export const MAX_DELETION_GRACE_S = 21 * 24 * 60 * 60;
/** The default grace period: 7 days, in seconds (`SAVESLOT_TENANT_DELETION_GRACE`). */
export const DEFAULT_DELETION_GRACE_S = 7 * 24 * 60 * 60;
/** How long past its due a deletion not completed is overdue, and how often that is logged again. */
export const OVERDUE_AFTER_MS = 24 * 60 * 60 * 1000;
/** How long opening the tenant's storage, and the freeze's write, wait for the tenant's lock (§9: seconds). */
export const FREEZE_LOCK_WAIT_MS = 5_000;
/** How long an external account's end is kept (§12 «Assertions that arrive after a sign-out»): 150 seconds. */
const ENDED_KEPT_MS = 150_000;

/** A deletion's number: `td_` and 26 random characters (§9). */
export const DELETION_ID = /^td_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Whom a deletion is of: a tenant by ID, a local account by name, an external account. */
export type DeletionTarget =
  | { readonly tenant: TenantId }
  | { readonly user: string }
  | { readonly subject: string; readonly issuer: string };

/** The deployment's sign-in: its accounts' tables, and the external login's issuer. */
export type DeletionIdentity = { readonly kind: "local" } | { readonly kind: "external" };

/**
 * Why a deletion's request was not done:
 * - `not_found`: no such tenant, account or deletion (exit 4);
 * - `refused`: not in this state (`why`), nothing changed (exit 5);
 * - `unavailable`: try again later (`why`), nothing changed (exit 7).
 */
export type TenantDeletionErrorCode = "not_found" | "refused" | "unavailable";
export type TenantDeletionRefusal =
  /** The tenant was deleted (`deleted_tenants`). */
  | "deleted"
  /** The tenant's database is not there: started again with `--database-missing`. */
  | "database_missing"
  /** `--database-missing`, and the database is there. */
  | "database_present"
  /** A withdrawal of a deletion past its point of no return. */
  | "purging"
  /** A withdrawal of a deletion completed. */
  | "completed"
  /** A withdrawal of a deletion withdrawn already. */
  | "withdrawn";
export type TenantDeletionUnavailable =
  /** The tenant's database could not be reached (§9 «A tenant database that cannot be reached and one that is not there»). */
  | "unreachable"
  /** A tenant's creation or an import holds the tenant. */
  | "busy";

export class TenantDeletionError extends Error {
  override readonly name = "TenantDeletionError";
  readonly code: TenantDeletionErrorCode;
  readonly why?: TenantDeletionRefusal | TenantDeletionUnavailable;
  constructor(
    code: TenantDeletionErrorCode,
    message: string,
    why?: TenantDeletionRefusal | TenantDeletionUnavailable,
  ) {
    super(message);
    this.code = code;
    if (why !== undefined) this.why = why;
  }
}

const notFound = (what: string) => new TenantDeletionError("not_found", what);
const refused = (why: TenantDeletionRefusal, what: string) =>
  new TenantDeletionError("refused", what, why);
const unavailable = (why: TenantDeletionUnavailable, what: string) =>
  new TenantDeletionError("unavailable", what, why);

/** The tenant's storage as a deletion finds it (§9 «A tenant database that cannot be reached and one that is not there»). */
type Probe =
  /** Opened: its `meta` is there. Closed by whoever got it. */
  | { readonly kind: "open"; readonly store: TenantStore }
  /** The database is there and holds no saveslot storage yet (a creation stopped before `meta`). */
  | { readonly kind: "no_meta" }
  /** Not there: the cell is the deployment's server, and the database refused as not existing. */
  | { readonly kind: "missing" }
  /** Anything else: out of reach, for now; `why`, when it is for which server the cell is on. */
  | { readonly kind: "unreachable"; readonly why?: DeletionWaiting };

/** What the deletion needs of its host (the daemon): the PostgreSQL side, behind ports. */
export interface TenantDeletionDeps {
  readonly db: ControlDb;
  readonly holders: ImportHolders;
  /** Opens a tenant's storage, never creating it. */
  readonly backend: StorageBackend;
  readonly identity: DeletionIdentity;
  /**
   * The server the cell is on (or `store`'s own connection, given one), as `cellItem` tells servers
   * apart, when it is the one the deployment records (its configuration fingerprint's), compared as
   * that one was told apart; else why not, undefined when none is recorded (no server started yet:
   * its start records one). Only there is a database refused as not existing taken
   * for not there. `tx` is the control database's transaction it is asked in, when it is in one:
   * what is recorded is read through it, since the control database runs one transaction at a time
   * and another would wait for this one for good.
   */
  readonly recordedServer: (
    cell: string,
    o?: { readonly tx?: ReadTx | undefined; readonly store?: TenantStore | undefined },
  ) => Promise<{ readonly server: string } | DeletionWaiting | undefined>;
  /**
   * Step ③: drops the tenant's databases (its own, staging, scratch), each not there as dropped.
   * A reason: the connection it would drop on is not, or not surely, to `server`, the one ①
   * recorded on the directory row, where a database not there is none dropped: nothing was done.
   * It must be the one the deployment records too, when it records one: the former one may still be
   * up, and the databases on the one in use. Another is `other_server`; with `inUse` (the former
   * server declared gone), `not_in_use`, also when none is recorded.
   */
  readonly dropDatabases: (
    entry: TenantEntry,
    server: string | undefined,
    inUse: boolean,
  ) => Promise<"dropped" | "not_in_use" | DeletionWaiting>;
  /**
   * Step ③'s instance step of the residue clean-up on the cell; or what it is missing; or why it
   * waits, as for `dropDatabases`.
   */
  readonly instanceResidue: (
    cell: string,
    server: string | undefined,
  ) => Promise<
    | { readonly done: true }
    | { readonly missing: readonly string[] }
    | { readonly waits: DeletionWaiting }
  >;
  /**
   * The tenant's databases by its name's prefix on the server the cell is on now, asked of that
   * server's catalog on one connection with which server it is, when it is another than `server`
   * (else how it compares). `not_in_use`: that server is not the one the deployment records either,
   * which says nothing of the databases on the one in use. Throws when it cannot be asked: that is
   * not none there.
   */
  readonly databasesHere: (
    entry: TenantEntry,
    server: string | undefined,
  ) => Promise<
    | "same"
    | "not_in_use"
    | DeletionWaiting
    | {
        readonly server: string;
        readonly names: readonly string[];
        /** Those of them ③'s drop does not name. */
        readonly beyond: readonly string[];
      }
  >;
  /** How the server `store`, a tenant's storage, is on compares with `server`. */
  readonly storeOn: (store: TenantStore, server: string) => Promise<"same" | DeletionWaiting>;
  /** Drops a staging database an import left (finishing an import whose holder ended). */
  readonly discardStaging: (tenant: TenantId, database: string) => Promise<void>;
  /**
   * Whether an error is a database or the cell out of reach (the connection could not be made, was
   * ended, or refused as too many): expected, the step waits for the next round, not logged.
   */
  readonly outOfReach: (e: unknown) => boolean;
  /**
   * Whether an error is a connection that got no answer from the cell's server (not one the server
   * refused, which says it is there): the scan then leaves the cell's other tenants to its next round.
   */
  readonly noAnswer: (e: unknown) => boolean;
  /** Tests only: the waits for the tenant's lock. */
  readonly freezeLockWaitMs?: number;
}

/**
 * A deletion started, or the one in progress returned as it is; or one waiting at `other_server`,
 * the server its databases were on declared gone by `databaseMissing`.
 */
export interface Started {
  readonly kind: "started" | "in_progress" | "declared";
  readonly tenant: TenantId;
  readonly deletion: string;
  readonly dueAt: string;
  /** An `unconfirmed` deletion this one replaced. */
  readonly replaced?: string;
}

/** An account with no directory row: nothing to keep, done at once (§9). */
export interface NoTenant {
  readonly kind: "no_tenant";
}

/** A withdrawal: done, or recorded on the directory row and finished by a scan later. */
export interface Withdrawn {
  readonly kind: "withdrawn" | "withdrawal_pending";
  readonly tenant: TenantId;
  readonly deletion: string;
}

/**
 * The instance's clean-up of a deletion done: `done`, or the grants and settings it lacked;
 * `not_run`: the server the databases were on was declared gone.
 */
export type DeletionResidue = "done" | "not_run" | readonly string[];

/**
 * Started without the tenant's storage (`TenantDeletion.noMeta`): its database was not there, by the
 * operator's word, or its creation had never finished. Left out when the storage was there.
 */
export type NoMetaAtStart = true;

/** What the directory row had of the tenant's storage when the deletion started: the receipt keeps it. */
export interface StorageAtStart {
  /** Whether it had none (`TenantDeletion.noMeta`); left out by a record that does not say. */
  readonly noMeta?: boolean;
  /** The tenant's state then: `creating` when its creation had not finished. */
  readonly prior?: "creating" | "active";
}

/** A deletion neither done nor withdrawn, as `--status` and `--list` give it. */
export interface DeletionInProgress {
  readonly state: "deleting" | "purging" | "unconfirmed";
  readonly deletion: string;
  readonly tenant: TenantId;
  readonly startedAt: string;
  readonly dueAt: string;
  readonly overdue: boolean;
  readonly reason?: UnconfirmedReason;
  readonly waiting?: DeletionWaiting;
  readonly declared?: DeletionDeclared;
  readonly noMeta?: NoMetaAtStart;
}

/** A deletion as `--status` gives it (§9; 06-cli §4.1). */
export type DeletionStatus =
  | DeletionInProgress
  | {
      readonly state: "withdrawn";
      readonly deletion: string;
      readonly tenant: TenantId;
      readonly withdrawnAt: string;
    }
  | ({
      readonly state: "completed";
      readonly deletion: string;
      readonly tenant: TenantId;
      readonly startedAt: string;
      readonly completedAt: string;
      readonly residue: DeletionResidue;
      readonly declared?: DeletionDeclared;
    } & StorageAtStart);

/** Whether the operator's word that its databases' server is gone is taken for a deletion. */
const declarable = (d: TenantDeletion): boolean =>
  d.state === "purging" && d.waiting === "other_server";

/** What a deletion would do (06-cli §4.1 `--preview`). */
export type DeletionPreview =
  | { readonly kind: "no_tenant" }
  | {
      readonly kind: "tenant";
      readonly tenant: TenantId;
      /** In progress already: that deletion. */
      readonly inProgress?: {
        readonly deletion: string;
        readonly dueAt: string;
        /** Waiting at ③ for the server its databases were on: `databaseMissing` is taken for it. */
        readonly declarable: boolean;
      };
      readonly dueAt: string;
      /** Undefined when the database is not there or out of reach. */
      readonly slots?: number;
      readonly bytes?: number;
      readonly connections?: number;
      readonly database: "present" | "missing" | "unreachable";
      /**
       * Deletions falling due in the grace period, carried out at once after a withdrawal: the
       * privacy deletions, and apart from them the whole slots' (a register entry of kind `slot`).
       */
      readonly privacyDeletions: number;
      readonly slotDeletions: number;
    };

/** The step of a deletion's carrying out (or of a withdrawal's finishing) an error stopped. */
export type DeletionStep = "purge" | "credentials" | "drop" | "catalog" | "withdraw";

/** A deletion put down by an unexpected error at `step`, for the server log (§9 «The service log»). */
export class DeletionStepFailed extends Error {
  readonly step: DeletionStep;
  readonly deletion: string;
  override readonly cause: unknown;
  constructor(step: DeletionStep, deletion: string, cause: unknown) {
    super(`step ${step} of ${deletion} failed`, { cause });
    this.name = "DeletionStepFailed";
    this.step = step;
    this.deletion = deletion;
    this.cause = cause;
  }
}

/**
 * The kind of an error, never its text (§9 «The service log»): the store's error code, a system error
 * code, or else the error's class name.
 */
export function errorKind(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(code)) return code;
  const name = (e as { name?: unknown } | null)?.name;
  return typeof name === "string" && name !== "" ? name : "unknown";
}

/** One outcome of a scan's work on a deletion, for the server log. */
export type ScanEvent =
  | {
      readonly kind: "deleted";
      readonly tenant: TenantId;
      readonly deletion: string;
      readonly cell: string;
      readonly residue: DeletionResidue;
      readonly declared?: DeletionDeclared;
    }
  | {
      readonly kind: "waiting";
      readonly tenant: TenantId;
      readonly deletion: string;
      readonly why: DeletionWaiting;
    }
  | { readonly kind: "overdue"; readonly tenant: TenantId; readonly deletion: string }
  | {
      readonly kind: "unconfirmed";
      readonly tenant: TenantId;
      readonly deletion: string;
      readonly why: UnconfirmedReason;
    };

export const sqlStateOf = (e: unknown): string | undefined => {
  const s = (e as { sqlState?: unknown } | null)?.sqlState;
  return typeof s === "string" ? s : undefined;
};

const addMs = (iso: string, ms: number): string => new Date(Date.parse(iso) + ms).toISOString();

/** The control database's clock, as an instant (§9: due is judged by it). */
async function dbNow(tx: { query: Tx["query"] }): Promise<string> {
  const r = await tx.query<{ now: string }>(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now`,
  );
  const v = r.rows[0]?.now;
  if (v === undefined) throw new Error("the control database gave no time");
  return v;
}

/**
 * The accounts' tables of both kinds of sign-in, each with its web logins', in the order they are
 * locked. A deployment changed from one to the other keeps the first kind's rows, a tenant's owner
 * among them: a deletion looks for its rows in both, where the tables are there.
 */
const ACCOUNTS = [
  { accounts: "accounts", key: "id", logins: "web_logins" },
  { accounts: "external_users", key: "user_id", logins: "external_logins" },
] as const;

export class TenantDeletions {
  readonly #d: TenantDeletionDeps;
  /** When each deletion was last logged overdue or unconfirmed, in this process. */
  readonly #logged = new Map<string, number>();
  /** The cells whose server gave no answer in this round of the scan. */
  readonly #silent = new Set<string>();
  /** The tenants no answer was got for, in the order the next round takes them, after the others. */
  #unanswered: readonly string[] = [];
  /** The unconfirmed deletions seen at the last scan, and why: logged from the next one on. */
  #seenUnconfirmed = new Map<string, UnconfirmedReason>();

  constructor(deps: TenantDeletionDeps) {
    this.#d = deps;
  }

  // ---- finding what is asked about ---------------------------------------------------------------

  /** The account's user; undefined when it is not there. */
  async #account(t: Exclude<DeletionTarget, { tenant: TenantId }>): Promise<UserId | undefined> {
    return this.#d.db.read(async (tx) => {
      if ("user" in t) {
        if (this.#d.identity.kind !== "local") return undefined;
        const r = await tx.query<{ id: string }>("SELECT id FROM accounts WHERE name = $1", [
          t.user,
        ]);
        return r.rows[0]?.id as UserId | undefined;
      }
      if (this.#d.identity.kind !== "external") return undefined;
      const r = await tx.query<{ user_id: string }>(
        "SELECT user_id FROM external_users WHERE issuer = $1 AND subject = $2",
        [t.issuer, t.subject],
      );
      return r.rows[0]?.user_id as UserId | undefined;
    });
  }

  async #row(
    where: "id" | "owner" | "deletion" | "withdrawn_deletion",
    v: string,
  ): Promise<TenantRow | undefined> {
    const r = await this.#d.db.read((tx) =>
      tx.query<TenantRow>(`SELECT ${TENANT_COLUMNS} FROM tenants WHERE ${where} = $1`, [v]),
    );
    return r.rows[0];
  }

  /** Read through `tx`, the control database's transaction it is asked in, when there is one. */
  async #wasDeleted(tenant: string, tx?: ReadTx): Promise<boolean> {
    const ask = (t: ReadTx) => t.query("SELECT 1 FROM deleted_tenants WHERE tenant = $1", [tenant]);
    const r = await (tx === undefined ? this.#d.db.read(ask) : ask(tx));
    return r.rows.length > 0;
  }

  /** A tenant with no directory row: deleted, or never there. */
  async #noRow(tenant: string, tx?: ReadTx): Promise<never> {
    if (await this.#wasDeleted(tenant, tx)) throw refused("deleted", "the tenant was deleted");
    throw notFound("no such tenant");
  }

  /**
   * The tenant a target names; an account with no directory row is `no_tenant`. A tenant ID in
   * neither the directory nor `deleted_tenants`, or an account not there, is `not_found`; a deleted
   * tenant is refused (`deleted`).
   */
  async #resolve(t: DeletionTarget): Promise<
    | { readonly kind: "tenant"; readonly row: TenantRow }
    | {
        readonly kind: "no_tenant";
        readonly user: UserId;
      }
  > {
    if ("tenant" in t) {
      const row = await this.#row("id", t.tenant);
      return row !== undefined ? { kind: "tenant", row } : this.#noRow(t.tenant);
    }
    const a = await this.#account(t);
    if (a === undefined) throw notFound("no such account");
    const row = await this.#row("owner", a);
    return row === undefined ? { kind: "no_tenant", user: a } : { kind: "tenant", row };
  }

  // ---- the tenant's storage ------------------------------------------------------------------------

  /** Opens the tenant's storage, its lock waited for a few seconds at most. */
  #open(ref: TenantEntry["ref"]): Promise<TenantStore> {
    return this.#d.backend.open(ref, {
      lockWaitMs: this.#d.freezeLockWaitMs ?? FREEZE_LOCK_WAIT_MS,
    });
  }

  /** The same under a row lock of the control database: waited for as `#asked` does, one that comes later closed. */
  #openInTime(ref: TenantEntry["ref"]): Promise<TenantStore> {
    const opening = this.#open(ref);
    return this.#within(
      () => opening,
      () => {
        opening.then((store) => store.close()).catch(() => {});
        if (ref.kind === "postgres") this.#silent.add(ref.cell);
        return new RetryLater();
      },
    );
  }

  /** Opens the tenant's storage, as §9 «A tenant database that cannot be reached and one that is not there» tells its outcomes apart. */
  async #probe(entry: TenantEntry, tx?: ReadTx): Promise<Probe> {
    let store: TenantStore;
    try {
      store = await (tx === undefined ? this.#open(entry.ref) : this.#openInTime(entry.ref));
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (code === "store_not_found") {
        if (sqlStateOf(e) !== "3D000") return { kind: "no_meta" };
        if (entry.ref.kind === "postgres") {
          const { cell } = entry.ref;
          const on = await this.#asked(cell, undefined, () =>
            this.#d.recordedServer(cell, { tx }),
          ).catch(() => undefined);
          if (typeof on === "object") return { kind: "missing" };
          return on === undefined ? { kind: "unreachable" } : { kind: "unreachable", why: on };
        }
      }
      if (entry.ref.kind === "postgres" && this.#d.noAnswer(e)) this.#silent.add(entry.ref.cell);
      return { kind: "unreachable" };
    }
    return { kind: "open", store };
  }

  /**
   * `doing`, waited for as long as a write of the freeze is; past that, `late`'s error. For what asks
   * the cell while a transaction of the control database is open: a server that stops answering
   * would hold it, and whatever else needs that connection, until TCP gives up.
   */
  async #within<T>(doing: () => Promise<T>, late: () => Error): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_, no) => {
      timer = setTimeout(() => no(late()), this.#d.freezeLockWaitMs ?? FREEZE_LOCK_WAIT_MS);
    });
    try {
      return await Promise.race([doing(), timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * `doing`, a question to `cell` under a row lock of the control database, on `store`'s connection when
   * given one; no answer in time: that connection cut, the cell taken as silent for the rest of the round,
   * and `RetryLater`.
   */
  #asked<T>(cell: string, store: TenantStore | undefined, doing: () => Promise<T>): Promise<T> {
    return this.#within(doing, () => {
      store?.sever?.();
      this.#silent.add(cell);
      return new RetryLater();
    });
  }

  /** The deletion the tenant's `meta` records a freeze for; undefined when none. */
  async #freezeOf(store: TenantStore): Promise<string | undefined> {
    const r = await store.read((tx) =>
      tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
        META_KEYS.deletionFreeze,
      ]),
    );
    return r.rows[0]?.value;
  }

  /**
   * One write transaction of the tenant's storage, its lock waited for a few seconds at most: past
   * that the store's connection is cut, the write certainly not done, and the tenant out of reach
   * for now. A seal no import accounts for (no holder mark on the directory row, which the caller
   * holds locked) is lifted first and the write tried again (§9 «Two records of the freeze»).
   */
  async #writeMeta(
    store: TenantStore,
    sql: string,
    params: readonly string[],
    unmarked: boolean,
  ): Promise<void> {
    const within = <T>(doing: () => Promise<T>) =>
      this.#within(doing, () => {
        store.sever?.();
        return unavailable("unreachable", "the tenant's storage is busy");
      });
    const once = () => within(() => store.write((tx) => tx.query(sql, [...params])));
    try {
      await once();
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code !== "tenant_sealed" || !unmarked) throw e;
      const seal = await within(() =>
        store.read((tx) =>
          tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [META_KEYS.sealed]),
        ),
      );
      const id = seal.rows[0]?.value;
      if (id !== undefined) await within(async () => store.unseal?.(id));
      await once();
    }
  }

  /** Runs `fn` with the probe, the store closed after; `tx`, the control transaction it is run in. */
  async #withProbe<T>(entry: TenantEntry, fn: (p: Probe) => Promise<T>, tx?: ReadTx): Promise<T> {
    const p = await this.#probe(entry, tx);
    try {
      return await fn(p);
    } finally {
      if (p.kind === "open") await p.store.close().catch(() => {});
    }
  }

  // ---- preview -------------------------------------------------------------------------------------

  async preview(target: DeletionTarget, o: { readonly graceS: number }): Promise<DeletionPreview> {
    const r = await this.#resolve(target);
    if (r.kind === "no_tenant") return { kind: "no_tenant" };
    const entry = tenantEntry(r.row);
    const now = await this.#d.db.read((tx) => dbNow(tx));
    const inProgress =
      entry.deletion !== undefined && entry.deletion.state !== "unconfirmed"
        ? {
            deletion: entry.deletion.id,
            dueAt: entry.deletion.dueAt,
            declarable: declarable(entry.deletion),
          }
        : undefined;
    const dueAt = inProgress?.dueAt ?? addMs(now, o.graceS * 1000);
    const anchors = await this.#d.db.read((tx) =>
      tx.query<{ entry: string }>("SELECT entry FROM anchor_deletions WHERE tenant = $1", [
        entry.id,
      ]),
    );
    let privacyDeletions = 0;
    let slotDeletions = 0;
    for (const a of anchors.rows) {
      let e: { kind?: unknown; state?: unknown; dueAt?: unknown; heldUntil?: unknown };
      try {
        e = JSON.parse(a.entry) as typeof e;
      } catch {
        continue;
      }
      if (e.state !== "pending" || typeof e.dueAt !== "string" || e.dueAt > dueAt) continue;
      // Held past it: not carried out in the grace period (03-deletion «A held deletion»).
      if (
        typeof e.heldUntil === "string" &&
        isHeld({ dueAt: e.dueAt, heldUntil: e.heldUntil }, dueAt)
      )
        continue;
      if (e.kind === "slot") slotDeletions++;
      else privacyDeletions++;
    }
    const base = {
      kind: "tenant" as const,
      tenant: entry.id,
      dueAt,
      privacyDeletions,
      slotDeletions,
      ...(inProgress === undefined ? {} : { inProgress }),
    };
    return this.#withProbe(entry, async (p) => {
      if (p.kind !== "open") {
        return {
          ...base,
          database:
            p.kind === "missing" ? "missing" : p.kind === "no_meta" ? "present" : "unreachable",
        };
      }
      const counts = await p.store.read(async (tx) => {
        const slots = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM slots");
        const conns = await tx.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM principals WHERE kind = 'connection' AND state <> 'revoked'",
        );
        const size = await tx.query<{ n: string }>(
          "SELECT pg_database_size(current_database())::text AS n",
        );
        return {
          slots: Number(slots.rows[0]?.n ?? 0),
          connections: Number(conns.rows[0]?.n ?? 0),
          bytes: Number(size.rows[0]?.n ?? 0),
        };
      });
      return { ...base, database: "present", ...counts };
    });
  }

  // ---- start ---------------------------------------------------------------------------------------

  /**
   * Starts the deletion of the target's tenant (§9 «The flow», «Two records of the freeze»): the freeze written in
   * the tenant's `meta`, then the directory row made `deleting`, under its row lock. One in progress
   * is returned as it is; an `unconfirmed` one is replaced. An account with no directory row is done
   * at once. `databaseMissing`: the operator confirmed the database will not come back.
   */
  async start(
    target: DeletionTarget,
    o: { readonly graceS: number; readonly databaseMissing?: boolean },
  ): Promise<Started | NoTenant> {
    if (!Number.isInteger(o.graceS) || o.graceS < 0 || o.graceS > MAX_DELETION_GRACE_S) {
      throw new RangeError("a grace period is 0 to 1814400 seconds");
    }
    const r = await this.#resolve(target);
    if (r.kind === "no_tenant") {
      if (await this.#endAccount(r.user)) return { kind: "no_tenant" };
      // A directory row was written meanwhile (a creation): that tenant is deleted.
      return this.start(target, o);
    }
    const before = tenantEntry(r.row);
    if (before.deletion !== undefined && before.deletion.state !== "unconfirmed") {
      if (o.databaseMissing === true && declarable(before.deletion))
        return this.#declareGone(before, before.deletion);
      return this.#inProgress(before);
    }
    // A creation's tenant, or one an import's mark is on: taken from its holder (§9).
    const needsHold = before.state === "creating" || before.importHolder !== undefined;
    let hold: ImportHold | undefined;
    if (needsHold) {
      hold = await this.#d.holders.take(before.id);
      if (hold === undefined) {
        throw unavailable(
          "busy",
          "the tenant is being created or imported into: try again shortly",
        );
      }
    }
    try {
      let entry = before;
      let leftMark: string | undefined;
      if (hold !== undefined && before.importHolder !== undefined) {
        const now = await this.#row("id", before.id);
        if (now?.import_holder !== null && now?.import_holder !== undefined) {
          const e = tenantEntry(now);
          entry = e;
          if ((await this.#withProbe(e, async (p) => p.kind)) === "missing") {
            // An import cannot be finished on a database not there. The mark of its holder, gone
            // (its lock is held here), stays: a withdrawal, the database put back, leaves the
            // import to be finished as any other; its staging database goes in ③.
            if (o.databaseMissing !== true)
              throw refused("database_missing", "the tenant's database is not there");
            leftMark = now.import_holder;
          } else {
            await finishAbandonedImport({
              open: () => this.#open(e.ref),
              discardStaging: this.#d.discardStaging,
              tenant: e.id,
              entry: e,
              hold,
            }).catch((err: unknown) => {
              throw unavailable(
                "unreachable",
                `the tenant's import could not be finished: ${String(err)}`,
              );
            });
            await hold.clear(now.import_holder);
          }
        }
      }
      // Opened before the control database's transaction, as ① does: a host that does not answer,
      // or a lock not let go, is waited for with neither its connection nor the row held.
      return await this.#withProbe(entry, async (p) => {
        if (p.kind !== "unreachable")
          return this.#startLocked(entry, p, o, { held: hold !== undefined, leftMark });
        // Out of reach, or gone with a deletion done or begun since the row was read: that is said.
        const now = await this.#row("id", entry.id);
        if (now === undefined) return this.#noRow(entry.id);
        const e = tenantEntry(now);
        if (e.deletion !== undefined && e.deletion.state !== "unconfirmed")
          return this.#inProgress(e);
        throw unavailable("unreachable", "the tenant's database is out of reach");
      });
    } finally {
      await hold?.release();
    }
  }

  /**
   * The operator's word that the server a deletion's databases were on is gone (§9 «A tenant database
   * that cannot be reached and one that is not there»): recorded on the row, while ③ waits there
   * only. ③ then looks at the server the cell is on now, and still drops on the former one if it
   * finds itself there after all.
   */
  async #declareGone(e: TenantEntry, d: TenantDeletion): Promise<Started> {
    const r = await this.#d.db.write((tx) =>
      tx.query(
        `UPDATE tenants SET deletion_declared = 'gone'
           WHERE id = $1 AND deletion = $2 AND state = 'purging' AND deletion_waiting = 'other_server'
             AND deletion_server IS NOT DISTINCT FROM $3::text
           RETURNING id`,
        [e.id, d.id, d.server ?? null],
      ),
    );
    if (r.rows.length > 0)
      return { kind: "declared", tenant: e.id, deletion: d.id, dueAt: d.dueAt };
    const now = await this.#row("id", e.id);
    return now === undefined ? this.#noRow(e.id) : this.#inProgress(tenantEntry(now));
  }

  async #inProgress(e: TenantEntry): Promise<Started> {
    const d = e.deletion;
    if (d === undefined) throw new Error("no deletion");
    return { kind: "in_progress", tenant: e.id, deletion: d.id, dueAt: d.dueAt };
  }

  /**
   * The start under the directory row's lock. `opened`, the storage `found` names, as found before
   * it: open, the freeze is written through it, unless the row names another database by now (an
   * import's swap); not open, that is judged again under the lock.
   */
  async #startLocked(
    found: TenantEntry,
    opened: Probe,
    o: { readonly graceS: number; readonly databaseMissing?: boolean },
    by: { readonly held: boolean; readonly leftMark: string | undefined },
  ): Promise<Started> {
    const tenant = found.id;
    const deletion = `td_${randomCrockford(26)}`;
    return this.#d.db.write(async (tx) => {
      const r = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE id = $1 FOR NO KEY UPDATE`,
        [tenant],
      );
      const row = r.rows[0];
      if (row === undefined) return this.#noRow(tenant, tx);
      const e = tenantEntry(row);
      if (e.deletion !== undefined && e.deletion.state !== "unconfirmed")
        return this.#inProgress(e);
      // An import marked it since, or a creation's tenant not held: the other goes first.
      const marked = row.import_holder !== null && row.import_holder !== by.leftMark;
      if (marked || (e.state === "creating" && !by.held)) {
        throw unavailable(
          "busy",
          "the tenant is being created or imported into: try again shortly",
        );
      }
      const now = await dbNow(tx);
      const dueAt = addMs(now, o.graceS * 1000);
      const freeze = async (p: Probe): Promise<boolean> => {
        if (p.kind === "unreachable")
          throw unavailable("unreachable", "the tenant's database is out of reach");
        if (o.databaseMissing === true) {
          if (p.kind === "missing") return true;
          throw refused("database_present", "the tenant's database is there");
        }
        if (p.kind === "missing") {
          if (e.state === "creating") return true;
          throw refused("database_missing", "the tenant's database is not there");
        }
        if (p.kind === "no_meta") {
          if (e.state === "creating") return true;
          throw unavailable("unreachable", "the tenant's database holds no storage");
        }
        await this.#writeMeta(
          p.store,
          "INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
          [META_KEYS.deletionFreeze, deletion],
          true,
        ).catch((err: unknown) => {
          // The tenant's connection lost since it was opened, not the control database's.
          if (this.#d.outOfReach(err))
            throw unavailable("unreachable", "the tenant's database went out of reach");
          throw err;
        });
        return false;
      };
      const noMeta =
        opened.kind === "open" && sameDatabase(e.ref, found.ref)
          ? await freeze(opened)
          : await this.#withProbe(e, freeze, tx);
      const replaced = e.deletion?.state === "unconfirmed" ? e.deletion.id : undefined;
      await tx.query(
        `UPDATE tenants SET state = 'deleting', deletion = $2, deletion_started_at = $3,
           deletion_due_at = $4, deletion_prior = $5, deletion_no_meta = $6, deletion_unconfirmed = NULL
           ${replaced === undefined ? "" : ", withdrawn_deletion = $7, withdrawn_at = $3"}
         WHERE id = $1`,
        [
          tenant,
          deletion,
          now,
          dueAt,
          e.state,
          noMeta,
          ...(replaced === undefined ? [] : [replaced]),
        ],
      );
      return {
        kind: "started",
        tenant,
        deletion,
        dueAt,
        ...(replaced === undefined ? {} : { replaced }),
      };
    });
  }

  /**
   * An account with no directory row (§9 «An account with no tenant directory row»): its web logins and its row deleted,
   * the external one's end recorded, under its advisory lock alone and its row locked, the
   * directory read in the same transaction. False, nothing done, when a row is there now.
   */
  async #endAccount(user: UserId): Promise<boolean> {
    const external = await this.#externalAccount(user);
    return this.#d.db.write(async (tx) => {
      if (!(await this.#lockAccounts(tx, user, external))) return true;
      const t = await tx.query("SELECT 1 FROM tenants WHERE owner = $1", [user]);
      if (t.rows.length > 0) return false;
      await forgetAccepter(tx, user);
      await clearShareIndex(tx, { user });
      await this.#deleteLogins(tx, user);
      await this.#deleteAccounts(tx, user, external);
      return true;
    });
  }

  /** The user's account of the external login; undefined when it has none. */
  async #externalAccount(
    user: UserId,
  ): Promise<{ readonly issuer: string; readonly subject: string } | undefined> {
    return this.#d.db.read(async (tx) => {
      if (!(await this.#has(tx, "external_users"))) return undefined;
      const r = await tx.query<{ issuer: string; subject: string }>(
        "SELECT issuer, subject FROM external_users WHERE user_id = $1",
        [user],
      );
      return r.rows[0];
    });
  }

  /**
   * The external account's advisory lock alone, then the user's account rows, of either kind,
   * locked (§12 «Lock order»). Whether there was one.
   */
  async #lockAccounts(
    tx: Tx,
    user: UserId,
    external: { readonly issuer: string; readonly subject: string } | undefined,
  ): Promise<boolean> {
    if (external !== undefined) {
      await tx.query("SELECT pg_advisory_xact_lock($1)", [
        accountLockKey(external.issuer, external.subject),
      ]);
    }
    let there = false;
    for (const t of ACCOUNTS) {
      if (!(await this.#has(tx, t.accounts))) continue;
      const r = await tx.query(`SELECT 1 FROM ${t.accounts} WHERE ${t.key} = $1 FOR UPDATE`, [
        user,
      ]);
      if (r.rows.length > 0) there = true;
    }
    return there;
  }

  /** The user's account rows, of either kind, deleted; the external one's end recorded. */
  async #deleteAccounts(
    tx: Tx,
    user: UserId,
    external: { readonly issuer: string; readonly subject: string } | undefined,
  ): Promise<void> {
    for (const t of ACCOUNTS) {
      if (await this.#has(tx, t.accounts))
        await tx.query(`DELETE FROM ${t.accounts} WHERE ${t.key} = $1`, [user]);
    }
    if (external !== undefined) await this.#recordEnded(tx, external.issuer, external.subject);
  }

  async #recordEnded(tx: Tx, issuer: string, subject: string): Promise<void> {
    const now = await dbNow(tx);
    await tx.query("DELETE FROM external_ended WHERE keep_until <= $1", [now]);
    await tx.query(
      `INSERT INTO external_ended (issuer, kind, value, ended_at, keep_until)
         VALUES ($1, 'sub', $2, $3, $4)
         ON CONFLICT (issuer, kind, value) DO UPDATE SET
           ended_at = GREATEST(external_ended.ended_at, EXCLUDED.ended_at),
           keep_until = GREATEST(external_ended.keep_until, EXCLUDED.keep_until)`,
      [issuer, subject, now, addMs(now, ENDED_KEPT_MS)],
    );
  }

  /**
   * A user's web logins, with the answer forms bound to them, and the viewer's one-time codes and
   * web sessions (when the web tables are there).
   */
  async #deleteLogins(tx: Tx, user: UserId): Promise<void> {
    const tables: string[] = [];
    const logins: string[] = [];
    for (const t of ACCOUNTS) {
      if (!(await this.#has(tx, t.logins))) continue;
      tables.push(t.logins);
      const r = await tx.query<{ id: string }>(
        `SELECT id FROM ${t.logins} WHERE user_id = $1 FOR UPDATE`,
        [user],
      );
      logins.push(...r.rows.map((l) => l.id));
    }
    if (logins.length > 0 && (await this.#has(tx, "web_forms"))) {
      await tx.query(
        `DELETE FROM web_forms WHERE split_part(bound_to, ' ', 1) = ANY (ARRAY(SELECT jsonb_array_elements_text($1::jsonb)))
           OR (split_part(bound_to, ' ', 1) = 'reauth'
             AND split_part(bound_to, ' ', 2) = ANY (ARRAY(SELECT jsonb_array_elements_text($2::jsonb))))`,
        // A page's form is bound to the login; the marker of a sign-in asked for again, to its hash.
        [JSON.stringify(logins), JSON.stringify(logins.map((id) => tokenHash(id)))],
      );
    }
    for (const t of tables) await tx.query(`DELETE FROM ${t} WHERE user_id = $1`, [user]);
    if (await this.#has(tx, "web_sessions")) {
      await tx.query("DELETE FROM web_codes WHERE user_id = $1", [user]);
      await tx.query("DELETE FROM web_sessions WHERE user_id = $1", [user]);
    }
  }

  async #has(tx: { query: Tx["query"] }, table: string): Promise<boolean> {
    const r = await tx.query<{ made: boolean }>("SELECT to_regclass($1) IS NOT NULL AS made", [
      table,
    ]);
    return r.rows[0]?.made === true;
  }

  // ---- withdrawal ----------------------------------------------------------------------------------

  /**
   * Withdraws a deletion in its grace period or unconfirmed (§9 «Withdrawal»): the freeze in `meta`
   * cleared first (only if it is this deletion's), then the directory row put back to the state it
   * had before. The tenant's storage out of reach: recorded on the row first (`withdrawal_pending`),
   * finished by a scan once the storage opens.
   */
  async withdraw(deletion: string): Promise<Withdrawn> {
    const row = await this.#row("deletion", deletion);
    if (row === undefined) return this.#d.db.read((tx) => this.#notInProgress(tx, deletion));
    if (row.state === "purging") throw refused("purging", "the deletion is being carried out");
    const e = tenantEntry(row);
    const cleared = await this.#clearFreeze(e, deletion);
    return this.#d.db.write(async (tx) => {
      const r = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE id = $1 FOR NO KEY UPDATE`,
        [e.id],
      );
      const now = r.rows[0];
      if (now === undefined || now.deletion !== deletion) return this.#notInProgress(tx, deletion);
      if (now.state === "purging") throw refused("purging", "the deletion is being carried out");
      if (!cleared) {
        await tx.query(
          "UPDATE tenants SET state = 'unconfirmed', deletion_unconfirmed = 'withdrawal_pending', deletion_waiting = NULL WHERE id = $1",
          [e.id],
        );
        return { kind: "withdrawal_pending", tenant: e.id, deletion };
      }
      await this.#putBack(tx, e.id, deletion);
      return { kind: "withdrawn", tenant: e.id, deletion };
    });
  }

  /** Why a deletion no directory row has in progress cannot be withdrawn. */
  async #notInProgress(tx: ReadTx, deletion: string): Promise<never> {
    const w = await tx.query("SELECT 1 FROM tenants WHERE withdrawn_deletion = $1", [deletion]);
    if (w.rows.length > 0) throw refused("withdrawn", "the deletion was withdrawn");
    const d = await tx.query("SELECT 1 FROM deleted_tenants WHERE deletion = $1", [deletion]);
    if (d.rows.length > 0) throw refused("completed", "the deletion is done");
    throw notFound("no such deletion");
  }

  /** The row back to the state before the deletion, the withdrawal recorded. */
  async #putBack(tx: Tx, tenant: TenantId, deletion: string): Promise<void> {
    const now = await dbNow(tx);
    await tx.query(
      `UPDATE tenants SET state = deletion_prior, deletion = NULL, deletion_started_at = NULL,
         deletion_due_at = NULL, deletion_prior = NULL, deletion_no_meta = NULL,
         deletion_unconfirmed = NULL, deletion_waiting = NULL, withdrawn_deletion = $2, withdrawn_at = $3
       WHERE id = $1`,
      [tenant, deletion, now],
    );
  }

  /** The freeze cleared from `meta` if it is `deletion`'s; true unless the storage is out of reach. */
  async #clearFreeze(e: TenantEntry, deletion: string): Promise<boolean> {
    return this.#withProbe(e, async (p) => {
      if (p.kind === "unreachable") return false;
      if (p.kind !== "open") return true;
      try {
        await this.#writeMeta(
          p.store,
          "DELETE FROM meta WHERE key = $1 AND value = $2",
          [META_KEYS.deletionFreeze, deletion],
          false,
        );
        return true;
      } catch {
        return false;
      }
    });
  }

  // ---- status --------------------------------------------------------------------------------------

  /** Every deletion not done and not withdrawn, the first due first, from the control database only. */
  async list(): Promise<readonly DeletionInProgress[]> {
    return this.#d.db.read(async (tx) => {
      const now = await dbNow(tx);
      const r = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE state IN ('deleting', 'purging', 'unconfirmed')
           ORDER BY deletion_due_at, id`,
      );
      return r.rows.flatMap((row) => {
        const e = tenantEntry(row);
        return e.deletion === undefined ? [] : [inProgressOf(e, e.deletion, now)];
      });
    });
  }

  /** A deletion by its number, or a tenant's latest, from the control database only. */
  async status(of: string): Promise<DeletionStatus> {
    return this.#d.db.read(async (tx) => {
      const now = await dbNow(tx);
      const byId = DELETION_ID.test(of);
      const rows = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE ${byId ? "deletion = $1 OR withdrawn_deletion = $1" : "id = $1"}`,
        [of],
      );
      const row = rows.rows[0];
      if (row !== undefined) {
        const e = tenantEntry(row);
        if (e.deletion !== undefined && (!byId || e.deletion.id === of)) {
          return inProgressOf(e, e.deletion, now);
        }
        if (e.withdrawn !== undefined && (!byId || e.withdrawn.deletion === of)) {
          return {
            state: "withdrawn",
            deletion: e.withdrawn.deletion,
            tenant: e.id,
            withdrawnAt: e.withdrawn.at,
          };
        }
      }
      const done = await tx.query<{
        deletion: string;
        tenant: string;
        started_at: string;
        completed_at: string | null;
        residue: string | null;
        declared: DeletionDeclared | null;
        no_meta: boolean | null;
        prior: "creating" | "active" | null;
      }>(
        `SELECT deletion, tenant, started_at, completed_at, residue, declared, no_meta, prior FROM deleted_tenants
           WHERE ${byId ? "deletion" : "tenant"} = $1 AND completed_at IS NOT NULL
           ORDER BY completed_at DESC LIMIT 1`,
        [of],
      );
      const d = done.rows[0];
      if (d === undefined || d.completed_at === null) throw notFound("no such deletion");
      return {
        state: "completed",
        deletion: d.deletion,
        tenant: d.tenant as TenantId,
        startedAt: d.started_at,
        completedAt: d.completed_at,
        residue:
          d.residue === null || d.residue === "done"
            ? "done"
            : d.residue === "not_run"
              ? "not_run"
              : d.residue.split(","),
        ...(d.declared === null ? {} : { declared: d.declared }),
        ...(d.no_meta === null ? {} : { noMeta: d.no_meta }),
        ...(d.prior === null ? {} : { prior: d.prior }),
      };
    });
  }

  // ---- carrying it out -----------------------------------------------------------------------------

  /**
   * One pass at the tenant's deletion, if it is due or `purging` (§9 «Execution: steps that can be re-entered»): its
   * holder lock taken first (another process at it: nothing, `busy`), held until ④ commits. Stops
   * where a step cannot be done now, to go on at the next pass. Gives what was done.
   */
  async carryOut(tenant: TenantId): Promise<
    | "done"
    | "not_due"
    | "unconfirmed"
    | "busy"
    | "retry"
    /** The former server declared gone, and this process's cell on another than the deployment's. */
    | "not_in_use"
    | ({
        readonly residue: DeletionResidue;
        readonly declared?: DeletionDeclared;
        readonly cell: string;
        readonly deletion: string;
      } & StorageAtStart)
  > {
    const hold = await this.#d.holders.take(tenant);
    if (hold === undefined) return "busy";
    try {
      const first = await this.#row("id", tenant);
      if (first === undefined) return "done";
      // Each step's error: expected (out of reach; ③'s database still connected to; ④'s deadlock,
      // §12 «Lock order») waits for the next pass, unlogged; any other is the step's.
      const step = async <T>(
        name: DeletionStep,
        deletion: string,
        fn: () => Promise<T>,
        expected?: (s: string | undefined) => boolean,
      ): Promise<T | "retry"> => {
        try {
          return await fn();
        } catch (e) {
          if (name === "drop" && this.#d.noAnswer(e)) this.#silent.add(first.cell);
          if (this.#d.outOfReach(e) || expected?.(sqlStateOf(e)) === true) return "retry";
          throw new DeletionStepFailed(name, deletion, e);
        }
      };
      if (first.state === "deleting") {
        // The tenant's database opened before ①'s transaction, which has the process's one control
        // connection: a host that does not answer is waited for with nothing of it held.
        const one = await step("purge", first.deletion as string, () =>
          this.#withProbe(tenantEntry(first), async (p) => {
            if (p.kind !== "unreachable") return this.#stepOne(tenant, p);
            const { id, waiting } = tenantEntry(first).deletion as TenantDeletion;
            // Out of reach otherwise: nothing is known of the server, and what was said stays.
            const now = await this.#d.db.read((tx) => dbNow(tx));
            if (p.why !== undefined && (first.deletion_due_at as string) <= now)
              await this.#setWaiting(tenant, id, waiting, p.why);
            return "retry" as const;
          }),
        );
        if (one !== "purging") return one;
      } else if (first.state !== "purging") {
        return "not_due";
      }
      const row = await this.#row("id", tenant);
      if (row === undefined || row.state !== "purging") return "done";
      const entry = tenantEntry(row);
      const deletion = row.deletion as string;
      const two = await step("credentials", deletion, () =>
        this.#d.db.write((tx) => this.#clearCredentials(tx, entry)),
      );
      if (two === "retry") return two;
      // ③: the databases, then the instance's step, whether or not this pass dropped anything.
      const cell = entry.ref.kind === "postgres" ? entry.ref.cell : "";
      let { server, waiting, declared } = entry.deletion ?? {};
      const atStart = { noMeta: entry.deletion?.noMeta === true, prior: entry.state };
      let reached = false;
      const inUse = (s: string | undefined) => {
        if (s === "55006") reached = true;
        return s === "55006";
      };
      const dropOn = (on: string | undefined) =>
        step("drop", deletion, () => this.#d.dropDatabases(entry, on, declared === "gone"), inUse);
      const finish = (residue: DeletionResidue) =>
        step(
          "catalog",
          deletion,
          () => this.#stepFour(entry, deletion, { residue, server, declared }),
          // A deadlock with a credential's write is a retry (§12 «Lock order»); a foreign key failure
          // is not: it means a row of the tenant this step does not delete, a fault to be logged.
          (s) => s === "40P01",
        );
      let drop = await dropOn(server);
      if (drop === "other_server" && declared === "gone") {
        // Declared gone, which says nothing of a copy that moved along to the server in use.
        const here = await step("drop", deletion, () => this.#lookHere(entry, deletion, server));
        if (here === "retry" || here === "not_in_use") return here;
        if (here === "none") {
          if ((await finish("not_run")) === "retry") return "retry";
          return { residue: "not_run", declared, ...atStart, cell, deletion };
        }
        if (typeof here === "object") {
          // That server on the row first: dropped as on the former one, each time compared.
          if (!(await this.#moved(tenant, deletion, server, here.server))) return "retry";
          server = here.server;
          declared = "moved";
          waiting = undefined;
          drop = await dropOn(server);
        } else drop = here;
      }
      if (drop === "not_in_use") return drop;
      if (drop === "dropped") reached = true;
      // On the server ① recorded: what was said while it could not be found no longer holds.
      if (reached && waiting !== undefined)
        await this.#setWaiting(tenant, deletion, waiting, undefined);
      // On the former server after all: the word on it is void, also for what this pass finds next.
      if (reached && declared === "gone") {
        await this.#d.db.write((tx) =>
          tx.query(
            "UPDATE tenants SET deletion_declared = NULL WHERE id = $1 AND deletion = $2 AND deletion_declared = 'gone'",
            [tenant, deletion],
          ),
        );
        declared = undefined;
      }
      if (drop === "retry") return drop;
      const r =
        drop === "dropped"
          ? await step("drop", deletion, () => this.#d.instanceResidue(cell, server))
          : { waits: drop };
      if (r === "retry") return r;
      if ("waits" in r) {
        // On another server nothing says the tenant's databases are gone: the row stays, until the
        // cell is on theirs again, or the operator declares that one gone.
        await this.#setWaiting(tenant, deletion, reached ? undefined : waiting, r.waits);
        return "retry";
      }
      const residue: DeletionResidue = "done" in r ? "done" : r.missing;
      if ((await finish(residue)) === "retry") return "retry";
      return {
        residue,
        ...(declared === undefined ? {} : { declared }),
        ...atStart,
        cell,
        deletion,
      };
    } finally {
      await hold.release();
    }
  }

  /**
   * What of the tenant is on the server the cell is on now, once the former one is declared gone
   * (§9 «A tenant database that cannot be reached and one that is not there»): `none`; that server,
   * when the database there is the copy that moved along, its `meta` with this tenant's ID and this
   * deletion's freeze; else why ③ goes on waiting. A server that cannot be asked is not `none`, nor
   * is one the deployment does not record: a command's own environment may lead to another.
   */
  async #lookHere(
    entry: TenantEntry,
    deletion: string,
    server: string | undefined,
  ): Promise<"none" | "not_in_use" | { readonly server: string } | DeletionWaiting | "retry"> {
    const here = await this.#d.databasesHere(entry, server);
    // The former one again by now: the next round drops there.
    if (here === "same") return "retry";
    if (typeof here === "string") return here;
    if (here.names.length === 0) return "none";
    const its = entry.ref.kind === "postgres" ? entry.ref.database : "";
    if (!here.names.includes(its) || here.beyond.length > 0) return "databases_unrecognized";
    let store: TenantStore | undefined;
    try {
      store = await this.#open(entry.ref);
      const on = await this.#d.storeOn(store, here.server);
      if (on !== "same") return on === "other_server" ? "retry" : on;
      const r = await store.read((tx) =>
        tx.query<{ key: string; value: string }>(
          "SELECT key, value FROM meta WHERE key IN ($1, $2)",
          [META_KEYS.tenantId, META_KEYS.deletionFreeze],
        ),
      );
      const meta = new Map(r.rows.map((x) => [x.key, x.value]));
      return meta.get(META_KEYS.tenantId) === entry.id &&
        meta.get(META_KEYS.deletionFreeze) === deletion
        ? { server: here.server }
        : "databases_unrecognized";
    } catch (e) {
      if (this.#d.outOfReach(e)) throw e;
      // Gone since the catalog was read; else there, and its `meta` not to be read.
      return sqlStateOf(e) === "3D000" ? "retry" : "databases_unrecognized";
    } finally {
      await store?.close().catch(() => {});
    }
  }

  /** The databases found on `to`, the former server declared gone: ③ is on that one since. */
  async #moved(
    tenant: TenantId,
    deletion: string,
    from: string | undefined,
    to: string,
  ): Promise<boolean> {
    const r = await this.#d.db.write((tx) =>
      tx.query(
        `UPDATE tenants SET deletion_server = $3, deletion_declared = 'moved', deletion_waiting = NULL
           WHERE id = $1 AND deletion = $2 AND state = 'purging' AND deletion_declared = 'gone'
             AND deletion_server IS NOT DISTINCT FROM $4::text
           RETURNING id`,
        [tenant, deletion, to, from ?? null],
      ),
    );
    return r.rows.length > 0;
  }

  /** Why ① or ③ waits, on the row, when it still says there what it did (`was`). */
  async #setWaiting(
    tenant: TenantId,
    deletion: string,
    was: DeletionWaiting | undefined,
    why: DeletionWaiting | undefined,
  ): Promise<void> {
    if (was === why) return;
    await this.#d.db.write((tx) =>
      tx.query(
        `UPDATE tenants SET deletion_waiting = $3 WHERE id = $1 AND deletion = $2
           AND state IN ('deleting', 'purging') AND deletion_waiting IS NOT DISTINCT FROM $4::text`,
        [tenant, deletion, why ?? null, was ?? null],
      ),
    );
  }

  /**
   * ①: past it, a withdrawal is refused. `opened`, the tenant's storage as found before: open, its
   * freeze is read through it under the row lock; not there, that is judged again under the lock.
   */
  async #stepOne(
    tenant: TenantId,
    opened: Probe,
  ): Promise<"purging" | "not_due" | "unconfirmed" | "retry" | "done"> {
    try {
      return await this.#d.db.write(async (tx) => {
        const r = await tx.query<TenantRow & { due: boolean }>(
          `SELECT ${TENANT_COLUMNS}, deletion_due_at <= to_char(clock_timestamp() AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS due
           FROM tenants WHERE id = $1 FOR NO KEY UPDATE`,
          [tenant],
        );
        const row = r.rows[0];
        if (row === undefined) return "done";
        if (row.state === "purging") return "purging";
        if (row.state !== "deleting") return "not_due";
        if (row.due !== true) return "not_due";
        const e = tenantEntry(row);
        const d = e.deletion;
        if (d === undefined) return "not_due";
        const judge = async (
          p: Probe,
        ): Promise<
          | { readonly server: string }
          | { readonly waits: DeletionWaiting }
          | UnconfirmedReason
          | "retry"
        > => {
          if (p.kind === "unreachable") return p.why === undefined ? "retry" : { waits: p.why };
          if (d.noMeta) {
            if (p.kind === "open") return "freeze_missing";
          } else {
            if (p.kind === "missing") return "database_missing";
            if (p.kind === "no_meta") return "freeze_missing";
            const frozen = await this.#asked(row.cell, p.store, () => this.#freezeOf(p.store));
            if (frozen !== d.id) return "freeze_missing";
          }
          // Passed: the server it was judged on goes on the row, for ③ to know it again by. What
          // the deployment records is written anew by a start on another address, the row is not.
          const on = p.kind === "open" ? p.store : undefined;
          const server = await this.#asked(row.cell, on, () =>
            this.#d.recordedServer(row.cell, { tx, store: on }),
          );
          if (server === undefined) return "retry";
          return typeof server === "object" ? server : { waits: server };
        };
        const check =
          opened.kind === "open" ? await judge(opened) : await this.#withProbe(e, judge, tx);
        if (check === "retry") throw new RetryLater();
        if (typeof check !== "object") {
          await tx.query(
            "UPDATE tenants SET state = 'unconfirmed', deletion_unconfirmed = $2, deletion_waiting = NULL WHERE id = $1",
            [tenant, check],
          );
          return "unconfirmed";
        }
        if ("waits" in check) {
          // Nothing decided: still `deleting`, and why, for whoever asks.
          await tx.query("UPDATE tenants SET deletion_waiting = $2 WHERE id = $1", [
            tenant,
            check.waits,
          ]);
          return "retry";
        }
        await tx.query(
          "UPDATE tenants SET state = 'purging', deletion_server = $2, deletion_waiting = NULL WHERE id = $1",
          [tenant, check.server],
        );
        await tx.query(
          `INSERT INTO deleted_tenants (deletion, tenant, started_at) VALUES ($1, $2, $3)
             ON CONFLICT (deletion) DO NOTHING`,
          [d.id, tenant, d.startedAt],
        );
        return "purging";
      });
    } catch (e) {
      if (e instanceof RetryLater) return "retry";
      throw e;
    }
  }

  /**
   * ② (and again in ④): the invitations it sent and its user's name; the index of what it shares
   * and of what is shared with its user; the tenant's web logins with their forms and the viewer's
   * codes and sessions, its codes and device codes, then its grants with their credentials and
   * refresh tokens, any credential left, and its confirmation page tokens (§12 «Lock order»).
   */
  async #clearCredentials(tx: Tx, e: TenantEntry, accepted?: UserId): Promise<void> {
    await clearInvitations(tx, e.id, accepted);
    await clearShareIndex(tx, { user: e.owner, tenant: e.id });
    await this.#deleteLogins(tx, e.owner);
    if (await this.#has(tx, "oauth_grants")) {
      await tx.query("DELETE FROM oauth_codes WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM oauth_device_codes WHERE tenant = $1", [e.id]);
      await tx.query("SELECT 1 FROM oauth_grants WHERE tenant = $1 FOR UPDATE", [e.id]);
      await tx.query(
        "DELETE FROM oauth_refresh_tokens WHERE grant_id IN (SELECT id FROM oauth_grants WHERE tenant = $1)",
        [e.id],
      );
      await tx.query("DELETE FROM credentials WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM oauth_grants WHERE tenant = $1", [e.id]);
    }
    await tx.query("DELETE FROM credentials WHERE tenant = $1", [e.id]);
    if (await this.#has(tx, "confirmations")) {
      await tx.query("DELETE FROM confirmations WHERE tenant = $1", [e.id]);
    }
    if (await this.#has(tx, "pending_operations")) {
      await tx.query("DELETE FROM pending_operations WHERE tenant = $1", [e.id]);
    }
    if (await this.#has(tx, "recent_login_issues")) {
      await tx.query("DELETE FROM recent_login_issues WHERE tenant = $1", [e.id]);
    }
  }

  /** ④: the directory row, its anchor and the account gone; the deletion's record completed. */
  async #stepFour(
    e: TenantEntry,
    deletion: string,
    by: {
      readonly residue: DeletionResidue;
      readonly server: string | undefined;
      readonly declared: DeletionDeclared | undefined;
    },
  ): Promise<"retry" | undefined> {
    const external = await this.#externalAccount(e.owner);
    return this.#d.db.write(async (tx) => {
      await this.#lockAccounts(tx, e.owner, external);
      const r = await tx.query<{
        state: string;
        deletion: string | null;
        deletion_server: string | null;
        deletion_declared: string | null;
        deletion_no_meta: boolean | null;
        deletion_prior: string | null;
      }>(
        "SELECT state, deletion, deletion_server, deletion_declared, deletion_no_meta, deletion_prior FROM tenants WHERE id = $1 FOR UPDATE",
        [e.id],
      );
      const now = r.rows[0];
      if (now?.state !== "purging" || now.deletion !== deletion) return undefined;
      // Another process found the databases on another server since: nothing here says they are gone.
      if (now.deletion_server !== (by.server ?? null)) return "retry";
      if (by.declared === "gone" && now.deletion_declared !== "gone") return "retry";
      // With the invitations the owner accepted in others' tenants: the account goes below.
      await this.#clearCredentials(tx, e, e.owner);
      await tx.query("DELETE FROM anchor_deletions WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM anchor_principals WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM anchor_artifact_deletions WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM anchor_artifacts WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM anchors WHERE tenant = $1", [e.id]);
      await tx.query("DELETE FROM tenants WHERE id = $1", [e.id]);
      await this.#deleteAccounts(tx, e.owner, external);
      await tx.query(
        "UPDATE deleted_tenants SET completed_at = $2, residue = $3, declared = $4, no_meta = $5, prior = $6 WHERE deletion = $1",
        [
          deletion,
          await dbNow(tx),
          typeof by.residue === "string" ? by.residue : by.residue.join(","),
          by.declared ?? null,
          now.deletion_no_meta === true,
          now.deletion_prior,
        ],
      );
      return undefined;
    });
  }

  /**
   * A withdrawal recorded on the row while the storage was out of reach, finished once it opens
   * (§9 «Withdrawal»): the freeze cleared if it is this deletion's, then the row put back if it is still
   * this deletion's `withdrawal_pending`. False when the storage is still out of reach.
   */
  async finishWithdrawal(tenant: TenantId): Promise<boolean> {
    const row = await this.#row("id", tenant);
    if (
      row === undefined ||
      row.state !== "unconfirmed" ||
      row.deletion_unconfirmed !== "withdrawal_pending"
    )
      return true;
    const e = tenantEntry(row);
    const deletion = row.deletion as string;
    try {
      return await this.#finishWithdrawal(e, deletion);
    } catch (err) {
      if (this.#d.outOfReach(err)) return false;
      throw new DeletionStepFailed("withdraw", deletion, err);
    }
  }

  async #finishWithdrawal(e: TenantEntry, deletion: string): Promise<boolean> {
    const tenant = e.id;
    if (!(await this.#clearFreeze(e, deletion))) return false;
    await this.#d.db.write(async (tx) => {
      const r = await tx.query<{
        state: string;
        deletion: string | null;
        deletion_unconfirmed: string | null;
      }>(
        "SELECT state, deletion, deletion_unconfirmed FROM tenants WHERE id = $1 FOR NO KEY UPDATE",
        [tenant],
      );
      const now = r.rows[0];
      if (
        now?.state !== "unconfirmed" ||
        now.deletion !== deletion ||
        now.deletion_unconfirmed !== "withdrawal_pending"
      )
        return;
      await this.#putBack(tx, tenant, deletion);
    });
    return true;
  }

  // ---- the scan ------------------------------------------------------------------------------------

  /**
   * One scan of the directory (§7 «Background tasks»): the deletions due carried out, those `purging` gone on
   * with, the `withdrawal_pending` withdrawals finished; then what is overdue or unconfirmed told,
   * the first time and every 24 hours after, in this process. One deletion at a time. `report`
   * gets what to log; a deletion's failure is reported (`failed`) and the scan goes on. Once a
   * cell's server gave no answer, the round leaves the cell's other tenants to the next, which
   * takes the tenant it got no answer for last: one that never answers does not keep the others.
   */
  async scan(
    report: (e: ScanEvent) => void,
    failed: (tenant: TenantId, e: DeletionStepFailed) => void,
  ): Promise<void> {
    const rows = await this.#d.db.read(async (tx) => {
      const now = await dbNow(tx);
      const r = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE state IN ('deleting', 'purging', 'unconfirmed')
           ORDER BY deletion_due_at, id`,
      );
      return { now, rows: r.rows };
    });
    this.#silent.clear();
    const last = this.#unanswered;
    const skipped: string[] = [];
    const asked: string[] = [];
    // Those with no answer the last time come after the others, the longest not asked first.
    const place = (r: TenantRow) => last.indexOf(r.id);
    for (const row of [...rows.rows].sort((a, b) => place(a) - place(b))) {
      const e = tenantEntry(row);
      const d = e.deletion;
      if (d === undefined) continue;
      const cell = e.ref.kind === "postgres" ? e.ref.cell : "";
      if (this.#silent.has(cell)) {
        if (last.includes(e.id)) skipped.push(e.id);
        continue;
      }
      try {
        if (d.state === "purging" || (d.state === "deleting" && d.dueAt <= rows.now)) {
          const r = await this.carryOut(e.id);
          if (typeof r === "object") {
            report({
              kind: "deleted",
              tenant: e.id,
              deletion: r.deletion,
              cell: r.cell,
              residue: r.residue,
              ...(r.declared === undefined ? {} : { declared: r.declared }),
            });
            this.#logged.delete(r.deletion);
          }
        } else if (d.state === "unconfirmed" && d.reason === "withdrawal_pending") {
          await this.finishWithdrawal(e.id);
        }
      } catch (err) {
        // Put down for this round; the next does it again (§7 «Background tasks»). Out of reach: expected.
        if (!(err instanceof DeletionStepFailed) && this.#d.outOfReach(err)) continue;
        failed(
          e.id,
          err instanceof DeletionStepFailed
            ? err
            : new DeletionStepFailed(stepAt(d.state), d.id, err),
        );
      } finally {
        if (this.#silent.has(cell)) asked.push(e.id);
      }
    }
    this.#unanswered = [...skipped, ...asked];
    // What is still overdue or unconfirmed after the work, read again.
    const after = await this.#d.db.read(async (tx) => {
      const now = await dbNow(tx);
      const r = await tx.query<TenantRow>(
        `SELECT ${TENANT_COLUMNS} FROM tenants WHERE state IN ('deleting', 'purging', 'unconfirmed')`,
      );
      return { now, rows: r.rows };
    });
    const nowMs = Date.parse(after.now);
    const unconfirmed = new Map<string, UnconfirmedReason>();
    for (const row of after.rows) {
      const e = tenantEntry(row);
      const d = e.deletion;
      if (d === undefined) continue;
      const due = (key: string) => {
        const last = this.#logged.get(key);
        return last === undefined || nowMs - last >= OVERDUE_AFTER_MS;
      };
      if (d.state !== "unconfirmed") {
        // By its reason: another one is something else for the operator to do.
        if (d.waiting !== undefined && due(`${d.id}:w:${d.waiting}`)) {
          this.#logged.set(`${d.id}:w:${d.waiting}`, nowMs);
          report({ kind: "waiting", tenant: e.id, deletion: d.id, why: d.waiting });
        }
        if (Date.parse(d.dueAt) + OVERDUE_AFTER_MS <= nowMs && due(d.id)) {
          this.#logged.set(d.id, nowMs);
          report({ kind: "overdue", tenant: e.id, deletion: d.id });
        }
        continue;
      }
      const why = d.reason ?? "freeze_missing";
      unconfirmed.set(d.id, why);
      // Told from the scan after the one that found it: a withdrawal's two steps may straddle ①.
      if (this.#seenUnconfirmed.get(d.id) === why && due(`${d.id}:u`)) {
        this.#logged.set(`${d.id}:u`, nowMs);
        report({ kind: "unconfirmed", tenant: e.id, deletion: d.id, why });
      }
    }
    this.#seenUnconfirmed = unconfirmed;
  }
}

const inProgressOf = (e: TenantEntry, d: TenantDeletion, now: string): DeletionInProgress => ({
  state: d.state,
  deletion: d.id,
  tenant: e.id,
  startedAt: d.startedAt,
  dueAt: d.dueAt,
  overdue: d.state !== "unconfirmed" && addMs(d.dueAt, OVERDUE_AFTER_MS) <= now,
  ...(d.reason === undefined ? {} : { reason: d.reason }),
  ...(d.waiting === undefined ? {} : { waiting: d.waiting }),
  ...(d.declared === undefined ? {} : { declared: d.declared }),
  ...(d.noMeta ? { noMeta: true } : {}),
});

const sameDatabase = (a: TenantEntry["ref"], b: TenantEntry["ref"]): boolean =>
  a.kind === "postgres" && b.kind === "postgres" && a.cell === b.cell && a.database === b.database;

class RetryLater extends Error {}

/** The step a deletion in this state would fail at, for an error outside a step's own. */
const stepAt = (state: TenantDeletion["state"]): DeletionStep =>
  state === "deleting" ? "purge" : state === "purging" ? "credentials" : "withdraw";

/** The SHA-256 of an idempotency key, as `tenant_deletion_keys` keeps it. */
export const deletionKeyHash = (key: string): string =>
  createHash("sha256").update(key, "utf8").digest("hex");
