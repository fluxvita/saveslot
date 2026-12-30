// The index rows of people an Artifact is shared with (12-artifacts/06-sharing §1, §6), as adding
// someone and opening the link change them: each in one transaction of the control database, under
// one lock of the tenant that shares.

import { type ReadTx, randomCrockford, type Tx } from "@fluxvita/saveslot-kernel";
import { ensureLink } from "../artifact-links.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import { sqlInstant } from "../control-tables.ts";
import type { DerivedKeys } from "../derived-keys.ts";
import { SHARES_MAX } from "./share-storage.ts";

/** The control database's clock as a statement runs: after a wait for a lock, not before it. */
const CLOCK = sqlInstant("clock_timestamp()");
/** An instant this long ago by the control database's clock, as the rows write one. */
const ago = (interval: string) => sqlInstant(`clock_timestamp() - interval '${interval}'`);
/** A row nobody claimed cannot be claimed any more (§1 "When one expires"). */
export const EXPIRED = `(x.user_id IS NULL AND x.created_at <= ${ago("30 days")})`;
/** Old enough that no adding is still between its two steps (§6). */
export const SETTLED = `(x.created_at <= ${ago("1 hour")})`;
/** Of the restore count the tenant has now: its share can be in force. */
export const CURRENT = `(x.restore_count = COALESCE(
  (SELECT a.restore_count FROM anchors a WHERE a.tenant = x.tenant), 0))`;

const SHARES_LOCK = 0x5ab0511b;
/** Held until `tx` ends: what one tenant adds, and what is claimed of it, goes one at a time. */
const lockShares = (tx: Tx, tenant: TenantId) =>
  tx.query("SELECT pg_advisory_xact_lock($1::int4, hashtext($2))", [SHARES_LOCK, tenant]);

/** Which row, and whose it was when it was read: it is changed only while both are so. */
export interface RowRead {
  readonly share: string;
  readonly user?: UserId;
}

export interface OfArtifact {
  readonly tenant: TenantId;
  readonly artifact: string;
}

const rowOf = (r: { share: string; user_id: string | null } | undefined): RowRead | undefined =>
  r === undefined
    ? undefined
    : { share: r.share, ...(r.user_id !== null ? { user: r.user_id as UserId } : {}) };

/** The row of an address (`comparableEmail`) of the Artifact, whatever it stands for. */
export async function rowOfEmail(
  tx: ReadTx,
  of: OfArtifact & { readonly email: string },
): Promise<RowRead | undefined> {
  const r = await tx.query<{ share: string; user_id: string | null }>(
    `SELECT share, user_id FROM artifact_share_index
      WHERE tenant = $1 AND artifact = $2 AND email = $3`,
    [of.tenant, of.artifact, of.email],
  );
  return rowOf(r.rows[0]);
}

/** Whether the row of this share ID is there, and of the restore count its tenant has now. */
export async function rowCurrent(tx: ReadTx, share: string): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM artifact_share_index x WHERE x.share = $1 AND ${CURRENT}`,
    [share],
  );
  return r.rows.length > 0;
}

/** Deletes a row by its share ID, whoever it is of now. */
export async function dropRow(tx: Tx, tenant: TenantId, share: string): Promise<void> {
  await tx.query("DELETE FROM artifact_share_index WHERE share = $1 AND tenant = $2", [
    share,
    tenant,
  ]);
}

/**
 * Step 1 of adding (§1 "Adding"): the row of the address with a new share ID, in place of `was`,
 * and the Artifact's link when it has none. Undefined when the row is no longer as it was read: it
 * may have been claimed since, and is to be judged again.
 */
export async function putRow(
  tx: Tx,
  keys: DerivedKeys,
  o: OfArtifact & {
    readonly email: string;
    /** The sharer as the other person sees them, masked. */
    readonly from?: string;
    readonly was: RowRead | undefined;
  },
): Promise<{ readonly share: string; readonly viewer: string } | undefined> {
  // Locked first (02-architecture §12 «Lock order»): one being deleted gets no row after its rows
  // were cleared.
  const tenant = await tx.query(
    "SELECT 1 FROM tenants WHERE id = $1 AND state = 'active' FOR SHARE",
    [o.tenant],
  );
  if (tenant.rows.length === 0)
    throw new ContractError("not_found", "no such Artifact", { reason: "artifact" });
  await lockShares(tx, o.tenant);
  const is = await rowOfEmail(tx, o);
  if (is?.share !== o.was?.share || is?.user !== o.was?.user) return undefined;
  const others = await tx.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM artifact_share_index x
      WHERE x.tenant = $1 AND x.artifact = $2 AND x.share IS DISTINCT FROM $3
        AND NOT ${EXPIRED} AND ${CURRENT}`,
    [o.tenant, o.artifact, is?.share ?? null],
  );
  if (Number(others.rows[0]?.n) >= SHARES_MAX)
    throw new ContractError("invalid_argument", `an Artifact has at most ${SHARES_MAX} shares`, {
      reason: "too_many_shares",
    });
  const had = await tx.query<{ viewer: string }>(
    "SELECT viewer FROM artifact_share_index WHERE tenant = $1 AND email = $2 LIMIT 1",
    [o.tenant, o.email],
  );
  const share = `sh_${randomCrockford(16)}`;
  const viewer = had.rows[0]?.viewer ?? `vw_${randomCrockford(16)}`;
  if (is !== undefined) await dropRow(tx, o.tenant, is.share);
  const made = await tx.query<{ created_at: string }>(
    `INSERT INTO artifact_share_index
       (share, email, from_name, tenant, artifact, viewer, restore_count, created_at)
     VALUES ($1, $2, $3, $4, $5, $6,
       COALESCE((SELECT restore_count FROM anchors WHERE tenant = $4), 0), ${CLOCK})
     RETURNING created_at`,
    [share, o.email, o.from ?? null, o.tenant, o.artifact, viewer],
  );
  await ensureLink(tx, keys, { ...o, now: made.rows[0]?.created_at as string });
  return { share, viewer };
}

/** The rows by which someone may open an Artifact (§1 "Opening" step 2). */
export interface Openable {
  /** The one their account has claimed. */
  readonly claimed?: RowRead & { readonly viewer: string };
  /** The one of their verified address, nobody's yet and not expired. */
  readonly offered?: RowRead & { readonly viewer: string };
}

/** Both only of the tenant's present restore count: an older one gives nothing. */
export async function openable(
  tx: ReadTx,
  o: OfArtifact & { readonly user: UserId; readonly email?: string },
): Promise<Openable> {
  const r = await tx.query<{ share: string; user_id: string | null; viewer: string }>(
    `SELECT x.share, x.user_id, x.viewer FROM artifact_share_index x
      WHERE x.tenant = $1 AND x.artifact = $2 AND ${CURRENT}
        AND (x.user_id = $3 OR (x.email = $4 AND x.user_id IS NULL AND NOT ${EXPIRED}))`,
    [o.tenant, o.artifact, o.user, o.email ?? null],
  );
  const of = (mine: boolean) => {
    const row = r.rows.find((x) => (x.user_id !== null) === mine);
    return row === undefined ? undefined : { ...(rowOf(row) as RowRead), viewer: row.viewer };
  };
  const [claimed, offered] = [of(true), of(false)];
  return {
    ...(claimed !== undefined ? { claimed } : {}),
    ...(offered !== undefined ? { offered } : {}),
  };
}

/**
 * Claims a row for an account (§1 "Opening" step 3), while it is still nobody's; whether it did.
 * The rows the account has of this Artifact that give nothing are deleted before it, as an account
 * has one of each Artifact: those of an older restore count, and `ended`, whose share the tenant
 * was asked about.
 */
export async function claimRow(
  tx: Tx,
  o: OfArtifact & {
    readonly share: string;
    readonly user: UserId;
    readonly accountName: string;
    readonly ended?: string;
  },
): Promise<boolean> {
  await lockShares(tx, o.tenant);
  // Every row it may change, in the order of the share IDs, as deleting a whole tenant locks them
  // (02-architecture §12 «Lock order»).
  await tx.query(
    `SELECT 1 FROM artifact_share_index
      WHERE share = $1 OR (tenant = $2 AND artifact = $3 AND user_id = $4)
      ORDER BY share FOR UPDATE`,
    [o.share, o.tenant, o.artifact, o.user],
  );
  const free = await tx.query(
    `SELECT 1 FROM artifact_share_index x
      WHERE x.share = $1 AND x.user_id IS NULL AND NOT ${EXPIRED} AND ${CURRENT}`,
    [o.share],
  );
  if (free.rows.length === 0) return false;
  await tx.query(
    `DELETE FROM artifact_share_index x
      WHERE x.tenant = $1 AND x.artifact = $2 AND x.user_id = $3
        AND (x.share = $4 OR NOT ${CURRENT})`,
    [o.tenant, o.artifact, o.user, o.ended ?? null],
  );
  // Claimed another in between: that one is theirs, and this stays.
  const other = await tx.query(
    `SELECT 1 FROM artifact_share_index WHERE tenant = $1 AND artifact = $2 AND user_id = $3`,
    [o.tenant, o.artifact, o.user],
  );
  if (other.rows.length > 0) return false;
  await tx.query(
    "UPDATE artifact_share_index SET user_id = $2, account_name = $3 WHERE share = $1",
    [o.share, o.user, o.accountName],
  );
  return true;
}
