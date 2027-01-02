// Operations waiting for a person's confirmation outside the front end that asked for them
// (docs/spec/13-web-viewer/08-reverification.md «Pending operations»). A front end in a browser, the
// web viewer or the deployer's own, that asks for one of `PENDING_KINDS` has it recorded here, with its parameters, and refused
// (`reverification_required`); a person confirms the recorded one elsewhere.
//
// Server mode keeps them in the control database (`pending_operations`, in the remote authorization
// group, so that a deployment without the viewer has the table too); local mode in the service's
// memory, gone when it stops. Every instant is of one clock: the control database's, or the local
// process's. `expired`, and `failed` of one left executing, are worked out when read, never stored:
// there is no moment at which a row has to be changed for them to hold.

import { createHash } from "node:crypto";
import { randomCrockford, type Tx } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import { DATABASE_NOW, sqlInstant } from "./control-tables.ts";

/** The contract operations that are recorded and confirmed. */
export const PENDING_KINDS = [
  "connections.issue",
  "connections.update",
  "export",
  "policy.set",
  "artifact.share_invite",
  "artifact.share_confirm",
] as const;
export type PendingKind = (typeof PENDING_KINDS)[number];

/**
 * Asked for by a version that shared by an invitation (12-artifacts/06-sharing): one still waiting is
 * listed and can be declined, and carrying it out is refused.
 */
export type OldSharingKind = "artifact.share_invite" | "artifact.share_confirm";
export const isOldSharing = (k: PendingKind): k is OldSharingKind =>
  k === "artifact.share_invite" || k === "artifact.share_confirm";
export const oldSharing = (): ContractError =>
  new ContractError("not_in_this_version", "an Artifact is shared in the web viewer now", {
    reason: "operation",
  });

/** How long one waits to be confirmed. */
export const PENDING_SECONDS = 10 * 60;
/** How long one may be executing before it counts as failed (its process stopped partway). */
export const EXECUTING_SECONDS = 5 * 60;
/** How many of a user's may wait at once. */
export const PENDING_LIMIT = 10;
/** How long one is kept once it has ended. */
export const PENDING_KEPT_SECONDS = 24 * 60 * 60;

export type PendingStatus =
  | "waiting"
  | "executing"
  | "executed"
  | "failed"
  | "rejected"
  | "voided"
  | "expired";

/** What is recorded: JSON with a version, names already resolved to IDs. */
export type PendingParams = { readonly v: 1 } & Readonly<Record<string, unknown>>;

/** Who asked for one: a front end in a browser, by what ends with its login. */
export type Asker =
  /** The web viewer: the web session by its token's hash (local mode: the short-lived token's). */
  | { readonly from: "viewer"; readonly session: string }
  /**
   * The deployer's front end: the console session's grant, and the platform session it came from.
   * What it asked for ends with the platform session, not with the grant, which is replaced every
   * fifteen minutes.
   */
  | { readonly from: "console"; readonly grant: string; readonly sid: string };

export interface PendingOperation {
  /** `cf_…`: names it, and is no credential. */
  readonly id: string;
  readonly user: UserId;
  readonly tenant: TenantId;
  readonly asker: Asker;
  readonly kind: PendingKind;
  readonly params: PendingParams;
  readonly paramsHash: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly status: PendingStatus;
  /**
   * Signing in again for its page did not make a newer sign-in: the page says so, and where the
   * sign-in does not say when it was made, it is for the command line only.
   */
  readonly reloginFailed?: true;
}

export interface NewPending {
  readonly user: UserId;
  readonly tenant: TenantId;
  readonly asker: Asker;
  readonly kind: PendingKind;
  readonly params: PendingParams;
  /** The request's idempotency key, and the fingerprint of what it asked for. */
  readonly key?: { readonly key: string; readonly fingerprint: string };
}

/** Why one was not recorded. */
export class PendingRefused extends Error {
  override readonly name = "PendingRefused";
  readonly why: "session_ended" | "key_reuse" | "limit";
  /** `limit`: seconds until the earliest one waiting expires. */
  readonly retryAfter: number | undefined;
  constructor(why: "session_ended" | "key_reuse" | "limit", retryAfter?: number) {
    super(why);
    this.why = why;
    this.retryAfter = retryAfter;
  }
}

/** Where they are kept. Each method that names a user finds that user's only. */
export interface PendingOperations {
  /**
   * Records one, or gives back the one the same login asked for under the same key while it waits.
   * `PendingRefused`: the session has ended, the key was used for something else, or too many wait.
   */
  begin(o: NewPending): Promise<PendingOperation>;
  get(user: UserId, id: string): Promise<PendingOperation | undefined>;
  /** Those waiting, the earliest first. */
  waiting(user: UserId): Promise<readonly PendingOperation[]>;
  /** From waiting to executing: the operation, for the one caller that made the change. */
  claim(user: UserId, id: string): Promise<PendingOperation | undefined>;
  /** From executing to how it ended; whether this made the change. */
  settle(id: string, to: "executed" | "failed"): Promise<boolean>;
  /**
   * Back from executing to waiting, its time running on: nothing was done, and the same may be
   * confirmed again (the tenant was not to be had). Voided if its login has ended meanwhile.
   */
  release(id: string): Promise<boolean>;
  reject(user: UserId, id: string): Promise<PendingOperation | undefined>;
  rejectAll(user: UserId): Promise<readonly PendingOperation[]>;
}

/** Keys in order at every level: the same parameters are the same bytes. */
function canonical(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canonical);
  if (x === null || typeof x !== "object") return x;
  const o = x as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(o)
      .sort()
      .map((k) => [k, canonical(o[k])]),
  );
}

/** The SHA-256 of a value's canonical JSON. */
export const canonicalHash = (x: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(canonical(x)), "utf8")
    .digest("hex");

const newId = (): string => `cf_${randomCrockford(16)}`;
/** An ID as written; anything else names none, and is not looked up. */
export const PENDING_ID = /^cf_[0-9A-HJKMNP-TV-Z]{16}$/;

const plus = (at: string, seconds: number): string =>
  new Date(Date.parse(at) + seconds * 1000).toISOString();
const secondsUntil = (at: string, now: string): number =>
  Math.max(1, Math.ceil((Date.parse(at) - Date.parse(now)) / 1000));

type Stored = Exclude<PendingStatus, "expired">;

/** What the stored state is at `now`. */
function statusAt(
  s: {
    readonly state: Stored;
    readonly startedAt: string | undefined;
    readonly expiresAt: string;
  },
  now: string,
): PendingStatus {
  if (s.state === "waiting" && s.expiresAt <= now) return "expired";
  if (
    s.state === "executing" &&
    s.startedAt !== undefined &&
    plus(s.startedAt, EXECUTING_SECONDS) <= now
  )
    return "failed";
  return s.state;
}

// ---- the control database (server mode) ----------------------------------------------------------

/**
 * The table, the same statements where the OAuth group is made and where it upgrades to format 6.
 * `idem_key`: unique while a row waits only, so that the key makes another once it has ended; an
 * expired row still says `waiting`, which `begin` takes out of the way first. `login`: the signing
 * in under which its page carried it out (`claimOnPage`), none when the command line did. `relogin_failed`: a
 * sign-in asked for on its page came back no newer, which the page says; it asks for one again only
 * where a sign-in says when it was made. Who asked is
 * the web session, or the console session's grant with its platform session (`Asker`); the grant is
 * no reference, since it may be cleared away before the row is.
 */
export const PENDING_TABLES: readonly string[] = [
  `CREATE TABLE pending_operations (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  web_session text,
  console_grant text,
  login_sid text,
  kind text NOT NULL,
  params text NOT NULL,
  params_hash text NOT NULL,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  state text NOT NULL CHECK (state IN ('waiting', 'executing', 'executed', 'failed', 'rejected', 'voided')),
  started_at text,
  ended_at text,
  idem_key text,
  idem_fingerprint text,
  login text,
  relogin_failed boolean NOT NULL DEFAULT false,
  CHECK (
    (web_session IS NOT NULL AND console_grant IS NULL AND login_sid IS NULL)
    OR (web_session IS NULL AND console_grant IS NOT NULL AND login_sid IS NOT NULL)
  )
)`,
  // One sign-in carries out one operation: held by the database, whatever two tabs send at once.
  "CREATE UNIQUE INDEX pending_operations_login ON pending_operations (login) WHERE login IS NOT NULL",
  "CREATE INDEX pending_operations_user ON pending_operations (user_id) WHERE state = 'waiting'",
  "CREATE INDEX pending_operations_session ON pending_operations (web_session) WHERE state = 'waiting'",
  "CREATE INDEX pending_operations_sid ON pending_operations (user_id, login_sid) WHERE login_sid IS NOT NULL",
  "CREATE INDEX pending_operations_tenant ON pending_operations (tenant)",
];

interface Row {
  id: string;
  user_id: string;
  tenant: string;
  web_session: string | null;
  console_grant: string | null;
  login_sid: string | null;
  kind: string;
  params: string;
  params_hash: string;
  created_at: string;
  expires_at: string;
  state: Stored;
  started_at: string | null;
  idem_fingerprint: string | null;
  relogin_failed: boolean;
  now: string;
}

const COLUMNS = `id, user_id, tenant, web_session, console_grant, login_sid, kind, params,
  params_hash, created_at, expires_at, state, started_at, idem_fingerprint, relogin_failed, ${DATABASE_NOW} AS now`;

/** The row's asker; the table's CHECK has exactly one of the two. */
const askerOf = (r: Row): Asker =>
  r.web_session !== null
    ? { from: "viewer", session: r.web_session }
    : { from: "console", grant: r.console_grant as string, sid: r.login_sid as string };

/** Whether two requests came from the same login, within which an idempotency key holds. */
const sameLogin = (a: Asker, b: Asker): boolean =>
  a.from === "viewer"
    ? b.from === "viewer" && a.session === b.session
    : b.from === "console" && a.sid === b.sid;

const entry = (r: Row): PendingOperation => ({
  id: r.id,
  user: r.user_id as UserId,
  tenant: r.tenant as TenantId,
  asker: askerOf(r),
  kind: r.kind as PendingKind,
  params: JSON.parse(r.params) as PendingParams,
  paramsHash: r.params_hash,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  status: statusAt(
    { state: r.state, startedAt: r.started_at ?? undefined, expiresAt: r.expires_at },
    r.now,
  ),
  ...(r.relogin_failed ? { reloginFailed: true } : {}),
});

/** The advisory lock class of a user's recording (two integers, as `CONFIRM_LOCK`): "SPen". */
export const USER_LOCK = 0x5350_656e;

/** The control database as this needs it. */
interface Db {
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

export class ControlPendingOperations implements PendingOperations {
  readonly #db: Db;
  constructor(db: Db) {
    this.#db = db;
  }

  begin(o: NewPending): Promise<PendingOperation> {
    return this.#db.write(async (tx) => {
      // The row of the session, or of the console session's grant, first, shared: a sign-out ends it
      // and voids what was asked for after, so either this sees it ended, or the sign-out sees this one. Its expiry was judged as the
      // request was authenticated, by the clock that wrote it, not by the database's.
      const live =
        o.asker.from === "viewer"
          ? await tx.query(
              "SELECT 1 FROM web_sessions WHERE token_hash = $1 AND user_id = $2 FOR SHARE",
              [o.asker.session, o.user],
            )
          : await tx.query(
              `SELECT 1 FROM oauth_grants
                 WHERE id = $1 AND principal = $2 AND login_sid = $3 AND voided_at IS NULL FOR SHARE`,
              [o.asker.grant, o.user, o.asker.sid],
            );
      if (live.rows.length === 0) throw new PendingRefused("session_ended");
      // One recording of a user's at a time: the count, and the key, hold for this one.
      await tx.query("SELECT pg_advisory_xact_lock($1::int4, hashtext($2))", [USER_LOCK, o.user]);
      const open = (
        await tx.query<Row & { idem_key: string | null }>(
          `SELECT ${COLUMNS}, idem_key FROM pending_operations
             WHERE user_id = $1 AND state = 'waiting' AND expires_at > ${DATABASE_NOW}
             ORDER BY created_at, id`,
          [o.user],
        )
      ).rows;
      if (o.key !== undefined) {
        const same = open.find((r) => sameLogin(askerOf(r), o.asker) && r.idem_key === o.key?.key);
        if (same !== undefined) {
          if (same.idem_fingerprint !== o.key.fingerprint) throw new PendingRefused("key_reuse");
          return entry(same);
        }
      }
      const first = open[0];
      if (first !== undefined && open.length >= PENDING_LIMIT)
        throw new PendingRefused("limit", secondsUntil(first.expires_at, first.now));
      // Dated as it is written, not by the transaction's `now()`: this one has waited for the locks
      // above, and a sign-in finished meanwhile must not count as made after it.
      const r = await tx.query<Row>(
        `INSERT INTO pending_operations (id, user_id, tenant, web_session, kind, params,
             params_hash, idem_key, idem_fingerprint, console_grant, login_sid, created_at,
             expires_at, state)
           SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ${sqlInstant("c.t")},
             ${sqlInstant(`c.t + interval '${PENDING_SECONDS} seconds'`)}, 'waiting'
             FROM (SELECT clock_timestamp() AS t) c
           RETURNING ${COLUMNS}`,
        [
          newId(),
          o.user,
          o.tenant,
          o.asker.from === "viewer" ? o.asker.session : null,
          o.kind,
          JSON.stringify(canonical(o.params)),
          canonicalHash(o.params),
          o.key?.key ?? null,
          o.key?.fingerprint ?? null,
          o.asker.from === "console" ? o.asker.grant : null,
          o.asker.from === "console" ? o.asker.sid : null,
        ],
      );
      return entry(r.rows[0] as Row);
    });
  }

  async get(user: UserId, id: string): Promise<PendingOperation | undefined> {
    return (await this.#select("id = $2", [user, id]))[0];
  }

  waiting(user: UserId): Promise<readonly PendingOperation[]> {
    return this.#select(`state = 'waiting' AND expires_at > ${DATABASE_NOW}`, [user]);
  }

  async claim(user: UserId, id: string): Promise<PendingOperation | undefined> {
    return (await this.#move("executing", "started_at", user, id))[0];
  }

  async reject(user: UserId, id: string): Promise<PendingOperation | undefined> {
    return (await this.#move("rejected", "ended_at", user, id))[0];
  }

  rejectAll(user: UserId): Promise<readonly PendingOperation[]> {
    return this.#move("rejected", "ended_at", user);
  }

  settle(id: string, to: "executed" | "failed"): Promise<boolean> {
    return this.#fromExecuting(id, `state = '${to}', ended_at = ${DATABASE_NOW}`);
  }

  release(id: string): Promise<boolean> {
    // Voided while it was executing (`VOID`): there is no waiting for it to go back to.
    return this.#fromExecuting(
      id,
      `state = CASE WHEN ended_at IS NULL THEN 'waiting' ELSE 'voided' END, started_at = NULL,
         login = NULL`,
    );
  }

  /** Whether the signing in `login` (as `claimOnPage` was given it) has carried one out already. */
  async loginUsed(login: string): Promise<boolean> {
    return this.#db.write(async (tx) => {
      const r = await tx.query("SELECT 1 FROM pending_operations WHERE login = $1", [login]);
      return r.rows.length > 0;
    });
  }

  /** Records that signing in again for its page made no newer sign-in. */
  async reloginFailed(user: UserId, id: string): Promise<void> {
    await this.#db.write((tx) =>
      tx.query(
        "UPDATE pending_operations SET relogin_failed = true WHERE user_id = $1 AND id = $2 AND state = 'waiting'",
        [user, id],
      ),
    );
  }

  #select(where: string, params: string[]): Promise<PendingOperation[]> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<Row>(
        `SELECT ${COLUMNS} FROM pending_operations WHERE user_id = $1 AND ${where}
           ORDER BY created_at, id`,
        params,
      );
      return r.rows.map(entry);
    });
  }

  /** From waiting, unexpired, to `to`: a conditional update, so that one of two callers makes it. */
  #move(
    to: "executing" | "rejected",
    at: "started_at" | "ended_at",
    user: UserId,
    id?: string,
  ): Promise<PendingOperation[]> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<Row>(
        `UPDATE pending_operations SET state = '${to}', ${at} = ${DATABASE_NOW}
           WHERE user_id = $1 AND state = 'waiting' AND expires_at > ${DATABASE_NOW}
             ${id === undefined ? "" : "AND id = $2"} RETURNING ${COLUMNS}`,
        id === undefined ? [user] : [user, id],
      );
      return r.rows.map(entry).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
    });
  }

  #fromExecuting(id: string, set: string): Promise<boolean> {
    return this.#db.write(async (tx) => {
      const r = await tx.query(
        `UPDATE pending_operations SET ${set} WHERE id = $1 AND state = 'executing' RETURNING 1`,
        [id],
      );
      return r.rows.length > 0;
    });
  }
}

/** Why a page did not carry one out: nothing changed, and its link is still good. */
export class PageClaimRefused extends Error {
  override readonly name = "PageClaimRefused";
  readonly why: "login_used" | "not_waiting" | "form" | "link";
  constructor(why: "login_used" | "not_waiting" | "form" | "link", o?: ErrorOptions) {
    super(why, o);
    this.why = why;
  }
}

/**
 * Takes the operation `id` from waiting to executing for its confirmation page, and uses the page's
 * form and its link up, all or nothing: in the transaction `tx`, which holds the login
 * (`IdentityProvider.inLogin`), so that none of it stands once that has ended. The operation first:
 * a signing in that carried out another one is told by the index of `login`. `PageClaimRefused` for
 * the caller to roll back on.
 */
export async function claimOnPage(
  tx: Tx,
  o: {
    readonly user: UserId;
    readonly id: string;
    /** What tells this signing in from another: not always the login's ID. */
    readonly login: string;
    /** The page's form token, by its hash, and what it was bound to. */
    readonly form: { readonly hash: string; readonly boundTo: string };
    /** The page's link, by its token's hash. */
    readonly link: string;
    /** The service's clock, which dated the form and the link. */
    readonly now: string;
    /** The page was shown at this instant or before (the click delay). */
    readonly shownBy: string;
  },
): Promise<PendingOperation> {
  const moved = await tx
    .query<Row>(
      `UPDATE pending_operations SET state = 'executing', started_at = ${DATABASE_NOW}, login = $3
         WHERE user_id = $1 AND id = $2 AND state = 'waiting' AND expires_at > ${DATABASE_NOW}
         RETURNING ${COLUMNS}`,
      [o.user, o.id, o.login],
    )
    .catch((e: unknown): never => {
      if ((e as { sqlState?: unknown } | undefined)?.sqlState === "23505")
        throw new PageClaimRefused("login_used", { cause: e });
      throw e;
    });
  const row = moved.rows[0];
  if (row === undefined) throw new PageClaimRefused("not_waiting");
  const form = await tx.query(
    "DELETE FROM web_forms WHERE hash = $1 AND bound_to = $2 AND expires_at > $3 RETURNING 1",
    [o.form.hash, o.form.boundTo, o.now],
  );
  if (form.rows.length === 0) throw new PageClaimRefused("form");
  const link = await tx.query(
    `UPDATE confirmations SET used_at = $2
       WHERE hash = $1 AND account = $4 AND object = $5
         AND used_at IS NULL AND voided_at IS NULL AND expires_at > $2
         AND shown_at IS NOT NULL AND shown_at <= $3 RETURNING 1`,
    [o.link, o.now, o.shownBy, o.user, o.id],
  );
  if (link.rows.length === 0) throw new PageClaimRefused("link");
  return entry(row);
}

/**
 * What voiding does to a row. One waiting is voided. One executing goes on, as it cannot be stopped,
 * and is marked by an `ended_at`, which one executing has not otherwise: `settle` writes over it,
 * `release` voids it. The session's row being gone would not say so: an expired one is swept in the end.
 */
const VOID = `state = CASE state WHEN 'waiting' THEN 'voided' ELSE state END, ended_at = ${DATABASE_NOW}`;

/** Of the rows `VOID` changed, those it voided. */
const voided = (rows: readonly { readonly state: Stored }[]): number =>
  rows.filter((r) => r.state === "voided").length;

/**
 * Those waiting that the web sessions `sessions` (their tokens' hashes) asked for, voided; how many
 * (one executing is, if it is released: `VOID`). In the transaction that deletes the sessions, after it has: see `begin`.
 */
export async function voidPendingOf(tx: Tx, sessions: readonly string[]): Promise<number> {
  if (sessions.length === 0) return 0;
  const r = await tx.query<{ state: Stored }>(
    `UPDATE pending_operations SET ${VOID}
       WHERE state IN ('waiting', 'executing')
         AND web_session = ANY (ARRAY(SELECT jsonb_array_elements_text($1::jsonb))) RETURNING state`,
    [JSON.stringify(sessions)],
  );
  return voided(r.rows);
}

/**
 * Those waiting that the deployer's front end asked for under `user`'s platform session `sid`, or
 * under any of them, voided as `voidPendingOf` does; how many. By what the row itself records, since
 * the grant may be gone by now. In the transaction that voids the grants, after it has: see `begin`.
 */
export async function voidConsolePending(
  tx: Tx,
  user: UserId,
  sid: string | undefined,
): Promise<number> {
  const r = await tx.query<{ state: Stored }>(
    `UPDATE pending_operations SET ${VOID}
       WHERE state IN ('waiting', 'executing') AND user_id = $1
         AND ${sid === undefined ? "login_sid IS NOT NULL" : "login_sid = $2"} RETURNING state`,
    sid === undefined ? [user] : [user, sid],
  );
  return voided(r.rows);
}

/** Every one waiting, voided (`saveslot server web revoke-all`); how many. */
export async function voidAllPending(tx: Tx): Promise<number> {
  // The remote authorization group may not be there: a control database made only in part.
  const has = await tx.query<{ there: boolean }>(
    "SELECT to_regclass('pending_operations') IS NOT NULL AS there",
  );
  if (has.rows[0]?.there !== true) return 0;
  const r = await tx.query<{ state: Stored }>(
    `UPDATE pending_operations SET ${VOID} WHERE state IN ('waiting', 'executing') RETURNING state`,
  );
  return voided(r.rows);
}

// ---- memory (local mode) -------------------------------------------------------------------------

interface Kept {
  readonly o: Omit<PendingOperation, "status">;
  readonly key: NewPending["key"];
  state: Stored;
  startedAt?: string;
}

export class LocalPendingOperations implements PendingOperations {
  readonly #all = new Map<string, Kept>();
  readonly #now: () => string;
  readonly #live: (asker: Asker, now: string) => boolean;

  /** `live`: whether the short-lived token of that hash is still good. */
  constructor(o: {
    readonly now: () => string;
    readonly live: (session: string, now: string) => boolean;
  }) {
    this.#now = o.now;
    // Local mode has no console sessions: they come from an external login.
    this.#live = (a, now) => a.from === "viewer" && o.live(a.session, now);
  }

  async begin(o: NewPending): Promise<PendingOperation> {
    const now = this.#now();
    this.#clear(now);
    if (!this.#live(o.asker, now)) throw new PendingRefused("session_ended");
    const open = this.#waiting(o.user, now);
    if (o.key !== undefined) {
      const same = open.find((k) => sameLogin(k.o.asker, o.asker) && k.key?.key === o.key?.key);
      if (same !== undefined) {
        if (same.key?.fingerprint !== o.key.fingerprint) throw new PendingRefused("key_reuse");
        return this.#out(same, now);
      }
    }
    const first = open[0];
    if (first !== undefined && open.length >= PENDING_LIMIT)
      throw new PendingRefused("limit", secondsUntil(first.o.expiresAt, now));
    const k: Kept = {
      o: {
        id: newId(),
        user: o.user,
        tenant: o.tenant,
        asker: o.asker,
        kind: o.kind,
        params: o.params,
        paramsHash: canonicalHash(o.params),
        createdAt: now,
        expiresAt: plus(now, PENDING_SECONDS),
      },
      key: o.key,
      state: "waiting",
    };
    this.#all.set(k.o.id, k);
    return this.#out(k, now);
  }

  /** Those a day past their expiry, gone. */
  #clear(now: string): void {
    for (const [id, k] of this.#all)
      if (plus(k.o.expiresAt, PENDING_KEPT_SECONDS) <= now) this.#all.delete(id);
  }

  async get(user: UserId, id: string): Promise<PendingOperation | undefined> {
    const now = this.#now();
    this.#clear(now);
    const k = this.#all.get(id);
    return k === undefined || k.o.user !== user ? undefined : this.#out(k, now);
  }

  async waiting(user: UserId): Promise<readonly PendingOperation[]> {
    const now = this.#now();
    return this.#waiting(user, now).map((k) => this.#out(k, now));
  }

  async claim(user: UserId, id: string): Promise<PendingOperation | undefined> {
    const now = this.#now();
    const k = this.#waiting(user, now).find((x) => x.o.id === id);
    if (k === undefined) return undefined;
    k.state = "executing";
    k.startedAt = now;
    return this.#out(k, now);
  }

  async settle(id: string, to: "executed" | "failed"): Promise<boolean> {
    const k = this.#all.get(id);
    if (k?.state !== "executing") return false;
    k.state = to;
    return true;
  }

  async release(id: string): Promise<boolean> {
    const k = this.#all.get(id);
    if (k?.state !== "executing") return false;
    k.state = "waiting";
    delete k.startedAt;
    return true;
  }

  async reject(user: UserId, id: string): Promise<PendingOperation | undefined> {
    return this.#reject(user, (k) => k.o.id === id)[0];
  }

  async rejectAll(user: UserId): Promise<readonly PendingOperation[]> {
    return this.#reject(user, () => true);
  }

  #reject(user: UserId, which: (k: Kept) => boolean): PendingOperation[] {
    const now = this.#now();
    return this.#waiting(user, now)
      .filter(which)
      .map((k) => {
        k.state = "rejected";
        return this.#out(k, now);
      });
  }

  /** In the order they were made: a map keeps it. */
  #waiting(user: UserId, now: string): Kept[] {
    return [...this.#all.values()].filter(
      (k) => k.o.user === user && this.#out(k, now).status === "waiting",
    );
  }

  /** As it is at `now`; one whose session has ended while it waited is voided. */
  #out(k: Kept, now: string): PendingOperation {
    const status = statusAt(
      { state: k.state, startedAt: k.startedAt, expiresAt: k.o.expiresAt },
      now,
    );
    if (status === "waiting" && !this.#live(k.o.asker, now)) {
      k.state = "voided";
      return { ...k.o, status: "voided" };
    }
    return { ...k.o, status };
  }
}
