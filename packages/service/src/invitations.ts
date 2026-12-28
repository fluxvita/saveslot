// Inviting another account and confirming who accepted (02-architecture §9 «Inviting and
// confirming»): the part every kind of access has in common, on the control database. What a kind
// gives is behind `AccessKind`; a kind with none defined can send no invitation and opens no link.
//
// Here are sending, the page's look and its accepting, listing and withdrawing, on the control
// database alone. What reads or writes the tenant too is in invitation-access.ts.

import { createHash, randomBytes } from "node:crypto";
import { type ReadTx, randomCrockford, type Tx } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { TenantId, UserId } from "./control-plane.ts";
import { sqlInstant } from "./control-tables.ts";
import { GIVEN_COLUMNS, type InvitationKind } from "./invitation-tables.ts";
import { canonicalHash } from "./pending-operations.ts";
import type { ControlDb } from "./server-control-plane.ts";
import type { OpenTenant } from "./tenant-pool.ts";
import { tokenHash } from "./tokens.ts";

/** How long an invitation is good, its confirmation included; and how many of a kind may be open. */
export const INVITATION_DAYS = 7;
export const OPEN_INVITATIONS = 20;

/** The status the control database keeps, and what it is seen as from outside (§9, the states). */
type Status = "sent" | "accepted" | "used" | "withdrawn";
export type InvitationState = "waiting" | "accepted" | "stalled" | "expired" | "used" | "withdrawn";

export interface Invitation {
  readonly id: string;
  readonly tenant: TenantId;
  readonly kind: InvitationKind;
  /** The principal that sent it. */
  readonly sentBy: string;
  readonly state: InvitationState;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** Who accepted it; emptied when their account is closed. */
  readonly acceptedBy?: UserId;
  /** Their account name then, while it is kept. */
  readonly accountName?: string;
  /** The ID the confirmation gave what it writes. */
  readonly resultId?: string;
  /** What is given: the kind's own columns. */
  readonly given: Readonly<Record<string, string>>;
}

/** Refuses one more of `kind` when {@link OPEN_INVITATIONS} are open. */
async function roomForOne(tx: ReadTx, tenant: TenantId, kind: InvitationKind): Promise<void> {
  const open = await tx.query<{ wait: unknown }>(
    `SELECT ceil(extract(epoch FROM expires_at::timestamptz - now())) AS wait FROM invitations
       WHERE tenant = $1 AND kind = $2 AND status <> 'withdrawn' AND written_at IS NULL
         AND expires_at > ${CLOCK}
       ORDER BY expires_at`,
    [tenant, kind],
  );
  if (open.rows.length >= OPEN_INVITATIONS) {
    throw new ContractError("rate_limited", "too many invitations of this kind are open", {
      reason: "quota",
      retry_after: Math.max(1, Number(open.rows[0]?.wait)),
    });
  }
}

/** How a result stands in the tenant now. */
export type ResultState = "valid" | "ended" | "absent";

/**
 * What the chapter of a kind settles (§9 «The kind»), for the parts that are the same for all.
 *
 * `control` runs in a transaction of the control database that has the invitation's row locked and,
 * but for `other` on the page, the advisory lock of (tenant, user): the kind's row comes after both
 * in the lock order (§12 «Lock order»).
 *
 * `tenant` is asked while the tenant is held open. `check` and `state` may be called with a
 * transaction of the control database open, so they read the tenant's storage only, by the
 * transaction given: whatever else they waited for there could wait for them. `covers`, `write` and
 * `end` are called with none open, and may use the control database.
 *
 * The kind's own operation that takes the access away does so with `InvitationAccess.takeAway`: the
 * result ended first, the row deleted after, and a confirmation under way minded.
 */
export interface AccessKind {
  readonly kind: InvitationKind;
  /** A new ID for what a confirmation writes. */
  newResultId(): string;
  readonly control: {
    /** The kind's row for this invitation's result is there: without it nothing is given. */
    has(tx: ReadTx, i: Invitation): Promise<boolean>;
    /** The result ID of another row giving `user` the same access, this invitation's own left out. */
    other(tx: ReadTx, i: Invitation, user: UserId): Promise<string | undefined>;
    /**
     * Writes the row, again when an invitation stopped half way is confirmed once more, with the
     * same result ID: it replaces the one there. A row `other` finds whose result the tenant has not, or has ended, gives
     * nothing and does not stop a confirmation: it may be there still, and this one takes its place.
     */
    put(tx: Tx, i: Invitation, user: UserId, resultId: string): Promise<void>;
    /**
     * Deletes this invitation's row, found by its result ID: another invitation to the same person
     * may have put its own in its place. Nothing there is no error.
     */
    remove(tx: Tx, i: Invitation): Promise<void>;
  };
  readonly tenant: {
    /**
     * What `acceptance` covers besides the person and the kind, as it is now: a JSON value, worked
     * out when the invitation is listed and again when it is confirmed. What is given being gone is
     * a value too (`check` refuses it), not an error.
     */
    covers(t: OpenTenant, i: Invitation): Promise<unknown>;
    state(tx: ReadTx, i: Invitation, resultId: string): Promise<ResultState>;
    /** Throws the refusal when what is given is no longer there, or `write` would refuse. */
    check(tx: ReadTx, i: Invitation, user: UserId): Promise<void>;
    /**
     * Writes the result; the same ID again makes no second one, and one that ended is refused.
     * `covers` is what the confirmation was compared with: when it has changed by the time of the
     * write, nothing is written and `confirmation_mismatch` (`changed`) is thrown. The invitation
     * is then stopped half way, with no access, and is confirmed again on what it is by then.
     */
    write(
      t: OpenTenant,
      i: Invitation,
      o: { readonly user: UserId; readonly resultId: string; readonly covers: unknown },
    ): Promise<void>;
    /** Ends the result; `absent` when the tenant does not have it, and nothing is done. */
    end(t: OpenTenant, i: Invitation, resultId: string): Promise<"ended" | "absent">;
  };
}

/** The kinds this deployment has. */
export type AccessKinds = Partial<Readonly<Record<InvitationKind, AccessKind>>>;

/** What the page finds for the person logged in (05-surfaces section 15). */
export type InvitationLook =
  | { readonly is: "open"; readonly invitation: Invitation }
  /** This person accepted it, and it is still to be confirmed. */
  | { readonly is: "accepted"; readonly invitation: Invitation; readonly code: string }
  /** It is this person's own tenant's. */
  | { readonly is: "own" }
  /** This person has what it gives already, by the kind's rows in the control database. */
  | { readonly is: "has_already"; readonly kind: InvitationKind }
  /** The tenant that sent it cannot be used for now. */
  | { readonly is: "unavailable" }
  /** Any other reason, in one wording. */
  | { readonly is: "gone" };

/** The control database's clock as a statement runs, not as its transaction began: after a wait for a lock. */
export const CLOCK = sqlInstant("clock_timestamp()");

export const INVITATION_COLUMNS = `id, tenant, kind, sent_by, status, created_at, expires_at, accepted_by, account_name,
  result_id, written_at, member_label, member_scopes, member_slots, artifact,
  expires_at <= ${CLOCK} AS past`;

export interface InvitationRow {
  readonly id: string;
  readonly tenant: string;
  readonly kind: InvitationKind;
  readonly sent_by: string;
  readonly status: Status;
  readonly created_at: string;
  readonly expires_at: string;
  readonly accepted_by: string | null;
  readonly account_name: string | null;
  readonly result_id: string | null;
  readonly written_at: string | null;
  readonly past: boolean;
}

function stateOf(r: InvitationRow): InvitationState {
  if (r.status === "withdrawn") return "withdrawn";
  if (r.written_at !== null) return "used";
  if (r.past) return "expired";
  if (r.status === "used") return "stalled";
  return r.status === "accepted" ? "accepted" : "waiting";
}

export function invitationOf(r: InvitationRow): Invitation {
  const all = r as unknown as Record<string, unknown>;
  return {
    id: r.id,
    tenant: r.tenant as TenantId,
    kind: r.kind,
    sentBy: r.sent_by,
    state: stateOf(r),
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    ...(r.accepted_by === null ? {} : { acceptedBy: r.accepted_by as UserId }),
    ...(r.account_name === null ? {} : { accountName: r.account_name }),
    ...(r.result_id === null ? {} : { resultId: r.result_id }),
    given: Object.fromEntries(GIVEN_COLUMNS[r.kind].map((c) => [c, String(all[c])])),
  };
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The short code both people see after accepting: it tells who accepted by more than a name. */
export function shortCode(id: string, user: UserId): string {
  const h = createHash("sha256").update(`${id} ${user}`, "utf8").digest();
  return [...h.subarray(0, 6)].map((b) => ALPHABET[b % 32]).join("");
}

/** What a confirmation is bound to: the person, the kind, and what the kind adds (`covers`). */
export function acceptanceOf(i: Invitation, user: UserId, covers: unknown): string {
  return canonicalHash({ user, kind: i.kind, covers });
}

/** The advisory lock of (tenant, user), exclusive until `tx` ends (§12 «Lock order»). */
export async function lockAccess(tx: Tx, tenant: TenantId, user: UserId): Promise<void> {
  await tx.query("SELECT pg_advisory_xact_lock($1::int4, hashtext($2))", [
    ACCESS_LOCK,
    `${tenant} ${user}`,
  ]);
}
const ACCESS_LOCK = 0x5ab0511a;

/** Whether the tenant's directory row, locked as `lock` says until `tx` ends, takes invitations. */
async function usable(tx: Tx, tenant: string, lock: string): Promise<boolean> {
  const r = await tx.query<{ state: string }>(`SELECT state FROM tenants WHERE id = $1 ${lock}`, [
    tenant,
  ]);
  const state = r.rows[0]?.state;
  return state !== undefined && state !== "deleting" && state !== "purging";
}

/**
 * Whether the person's account row, of either kind of login, is there and enabled; locked shared
 * until `tx` ends, but where it is only looked at (`lock` empty).
 */
export async function accountActive(
  tx: ReadTx,
  user: UserId,
  lock: "FOR SHARE" | "" = "FOR SHARE",
): Promise<boolean> {
  for (const [table, key] of [
    ["accounts", "id"],
    ["external_users", "user_id"],
  ] as const) {
    const made = await tx.query<{ made: boolean }>("SELECT to_regclass($1) IS NOT NULL AS made", [
      table,
    ]);
    if (made.rows[0]?.made !== true) continue;
    const r = await tx.query<{ state: string }>(
      `SELECT state FROM ${table} WHERE ${key} = $1 ${lock}`,
      [user],
    );
    if (r.rows.length > 0) return r.rows[0]?.state === "active";
  }
  return false;
}

export class Invitations {
  readonly #db: ControlDb;
  readonly #kinds: AccessKinds;
  constructor(db: ControlDb, kinds: AccessKinds) {
    this.#db = db;
    this.#kinds = kinds;
  }

  /**
   * Sends one: the token is given this once, and only its hash is kept. `given` is the kind's own
   * columns, which the kind has checked. The directory row is locked before the open ones are
   * counted, so that two sent at once do not both count the last place.
   */
  async send(o: {
    readonly tenant: TenantId;
    readonly by: string;
    readonly kind: InvitationKind;
    readonly given: Readonly<Record<string, string>>;
  }): Promise<{ readonly invitation: Invitation; readonly token: string }> {
    if (this.#kinds[o.kind] === undefined)
      throw new Error(`no kind ${o.kind} of access is defined`);
    const token = randomBytes(32).toString("base64url");
    const columns = GIVEN_COLUMNS[o.kind];
    return this.#db.write(async (tx) => {
      if (!(await usable(tx, o.tenant, "FOR NO KEY UPDATE"))) {
        throw new ContractError("unauthenticated", "the tenant is being deleted", {
          reason: "account_disabled",
        });
      }
      await roomForOne(tx, o.tenant, o.kind);
      const r = await tx.query<InvitationRow>(
        `INSERT INTO invitations (id, tenant, kind, token_hash, sent_by, status, created_at, expires_at,
             ${columns.join(", ")})
           SELECT $1, $2, $3, $4, $5, 'sent', ${sqlInstant("c.t")},
             ${sqlInstant(`c.t + interval '${INVITATION_DAYS} days'`)},
             ${columns.map((_, i) => `$${i + 6}`).join(", ")}
             FROM (SELECT clock_timestamp() AS t) c
           RETURNING ${INVITATION_COLUMNS}`,
        [
          `in_${randomCrockford(16)}`,
          o.tenant,
          o.kind,
          tokenHash(token),
          o.by,
          ...columns.map((c) => o.given[c] ?? null),
        ],
      );
      return { invitation: invitationOf(r.rows[0] as InvitationRow), token };
    });
  }

  /** Refused as `send` would be now, when as many as may be are open; `send` judges it again. */
  checkRoom(tenant: TenantId, kind: InvitationKind): Promise<void> {
    return this.#db.read((tx) => roomForOne(tx, tenant, kind));
  }

  /** What the page shows the person logged in for the link's token. Changes nothing. */
  look(token: string, user: UserId): Promise<InvitationLook> {
    return this.#db.write((tx) => this.#look(tx, token, user));
  }

  async #look(tx: Tx, token: string, user: UserId): Promise<InvitationLook> {
    // Their account first, then the tenant, then the invitation (§12 «Lock order»). The tenant of an
    // invitation never changes, so it is read before it is locked.
    if (!(await accountActive(tx, user))) return { is: "gone" };
    const at = await tx.query<{ tenant: string; owner: string }>(
      `SELECT i.tenant, t.owner FROM invitations i JOIN tenants t ON t.id = i.tenant WHERE i.token_hash = $1`,
      [tokenHash(token)],
    );
    const of = at.rows[0];
    if (of === undefined) return { is: "gone" };
    const served = await usable(tx, of.tenant, "FOR SHARE");
    const r = await tx.query<InvitationRow>(
      `SELECT ${INVITATION_COLUMNS} FROM invitations WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash(token)],
    );
    const row = r.rows[0];
    if (row === undefined) return { is: "gone" };
    const i = invitationOf(row);
    const kind = this.#kinds[i.kind];
    if (kind === undefined) return { is: "gone" };
    const mine = i.acceptedBy === user && (i.state === "accepted" || i.state === "stalled");
    if (i.state !== "waiting" && !mine) return { is: "gone" };
    if (!served) return { is: "unavailable" };
    if (of.owner === user) return { is: "own" };
    if (mine) return { is: "accepted", invitation: i, code: shortCode(i.id, user) };
    if ((await kind.control.other(tx, i, user)) !== undefined)
      return { is: "has_already", kind: i.kind };
    return { is: "open", invitation: i };
  }

  /**
   * Accepts it for the person logged in, by the account name the page showed them. One person can;
   * they have no access by it. What the page is to show when it was not accepted, otherwise.
   */
  accept(token: string, user: UserId, accountName: string): Promise<InvitationLook> {
    return this.#db.write(async (tx) => {
      const found = await this.#look(tx, token, user);
      if (found.is !== "open") return found;
      const r = await tx.query<InvitationRow>(
        `UPDATE invitations SET status = 'accepted', accepted_by = $2, account_name = $3
           WHERE id = $1 AND status = 'sent' AND expires_at > ${CLOCK} RETURNING ${INVITATION_COLUMNS}`,
        [found.invitation.id, user, accountName],
      );
      const row = r.rows[0];
      if (row === undefined) return { is: "gone" };
      return { is: "accepted", invitation: invitationOf(row), code: shortCode(row.id, user) };
    });
  }

  /** The tenant's of one kind, but those used and withdrawn, newest first. */
  async list(tenant: TenantId, kind: InvitationKind): Promise<readonly Invitation[]> {
    const r = await this.#db.read((tx) =>
      tx.query<InvitationRow>(
        `SELECT ${INVITATION_COLUMNS} FROM invitations
           WHERE tenant = $1 AND kind = $2 AND status <> 'withdrawn' AND written_at IS NULL
           ORDER BY created_at DESC, id`,
        [tenant, kind],
      ),
    );
    return r.rows.map(invitationOf);
  }

  /**
   * Withdraws one: only while its result is not recorded as written to the tenant, and with the
   * kind's row, so there is no access from then on. One with a result ID is marked, for that result
   * to be ended in the tenant (`endResult`). Withdrawn already: the same answer.
   */
  withdraw(
    tenant: TenantId,
    id: string,
  ): Promise<{ readonly invitation: Invitation; readonly endResult: boolean }> {
    return this.#db.write(async (tx) => {
      const r = await tx.query<InvitationRow & { end_result: boolean }>(
        `SELECT ${INVITATION_COLUMNS}, end_result FROM invitations WHERE tenant = $1 AND id = $2 FOR UPDATE`,
        [tenant, id],
      );
      const row = r.rows[0];
      if (row === undefined) {
        throw new ContractError("not_found", "no such invitation", { reason: "invitation" });
      }
      const i = invitationOf(row);
      if (i.state === "withdrawn") return { invitation: i, endResult: row.end_result };
      if (i.state === "used") {
        throw new ContractError("invalid_argument", "the invitation was used", {
          reason: "invitation_used",
        });
      }
      if (i.resultId !== undefined) {
        const kind = this.#kinds[i.kind];
        if (kind === undefined) throw new Error(`no kind ${i.kind} of access is defined`);
        if (i.acceptedBy !== undefined) await lockAccess(tx, tenant, i.acceptedBy);
        await kind.control.remove(tx, i);
      }
      const done = await tx.query<InvitationRow>(
        `UPDATE invitations SET status = 'withdrawn', account_name = NULL, end_result = result_id IS NOT NULL
           WHERE id = $1 RETURNING ${INVITATION_COLUMNS}`,
        [id],
      );
      return {
        invitation: invitationOf(done.rows[0] as InvitationRow),
        endResult: i.resultId !== undefined,
      };
    });
  }
}
