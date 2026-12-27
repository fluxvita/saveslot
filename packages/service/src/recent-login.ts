// Connections a console session issues directly after a recent sign-in (docs/spec/13-web-viewer/
// 08-reverification.md «A console session issues a connection after a recent sign-in»): when it may,
// and the mark each leaves in the control database, by which `connections.list` tells them apart
// and one signing in is good for `RECENT_LOGIN_LIMIT`.

import { newConnectionId } from "@fluxvita/saveslot-kernel";
import type { ConnectionId, TenantId, UserId } from "./control-plane.ts";
import { sqlInstant } from "./control-tables.ts";
import { type Asker, PendingRefused, USER_LOCK } from "./pending-operations.ts";
import type { ControlDb } from "./server-control-plane.ts";

/** `SAVESLOT_RECENT_LOGIN_SECONDS` when it is not set. */
export const RECENT_LOGIN_SECONDS = 600;

/**
 * How many connections one signing in is good for. One is told by the user and its instant alone,
 * as the confirmation page tells it: a platform session more with the same instant gives no more.
 */
export const RECENT_LOGIN_LIMIT = 3;

/** The most a connection issued this way may do: the scopes given when none are asked for. */
const WITHIN: ReadonlySet<unknown> = new Set([
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
]);

/** Whether what is asked for may be issued directly at all; `asked` as recorded, IDs and all. */
export const withinRecentLogin = (asked: Readonly<Record<string, unknown>>): boolean => {
  const { scopes, slots } = asked;
  return (
    Array.isArray(scopes) &&
    scopes.every((s) => WITHIN.has(s)) &&
    Array.isArray(slots) &&
    slots.length > 0
  );
};

/**
 * `recent_login_issues`: a mark for each, written before the connection is issued, so that one
 * whose issuing was cut short is a mark of no connection, and no connection is without its mark.
 * It stays as long as the tenant, since the list shows a revoked connection too.
 */
export const RECENT_LOGIN_TABLES: readonly string[] = [
  `CREATE TABLE recent_login_issues (
  tenant text NOT NULL,
  connection text NOT NULL,
  user_id text NOT NULL,
  auth_time text NOT NULL,
  issued_at text NOT NULL,
  PRIMARY KEY (tenant, connection)
)`,
  "CREATE INDEX recent_login_issues_login ON recent_login_issues (user_id, auth_time)",
];

/**
 * Marks a connection to be issued directly by the console session `asker`, and gives the ID to
 * issue it by; undefined when its signing in is not recent (none recorded, longer ago than
 * `seconds`) or has been good for `RECENT_LOGIN_LIMIT` already. Throws `PendingRefused`
 * (`session_ended`) when its grant is voided or gone. The mark is committed when this returns.
 */
export function markRecentLogin(
  db: Pick<ControlDb, "write">,
  o: {
    readonly user: UserId;
    readonly tenant: TenantId;
    readonly asker: Asker & { readonly from: "console" };
    readonly seconds: number;
  },
): Promise<ConnectionId | undefined> {
  const connection = newConnectionId();
  return db.write(async (tx) => {
    // The locks of a recording (./pending-operations.ts): the grant, then one of the user's at a
    // time, so that the count holds for this one.
    const grant = await tx.query<{ auth_time: string | null }>(
      `SELECT auth_time FROM oauth_grants
         WHERE id = $1 AND principal = $2 AND login_sid = $3 AND voided_at IS NULL FOR SHARE`,
      [o.asker.grant, o.user, o.asker.sid],
    );
    const row = grant.rows[0];
    if (row === undefined) throw new PendingRefused("session_ended");
    if (row.auth_time === null || o.seconds <= 0) return undefined;
    await tx.query("SELECT pg_advisory_xact_lock($1::int4, hashtext($2))", [USER_LOCK, o.user]);
    const r = await tx.query(
      `INSERT INTO recent_login_issues (tenant, connection, user_id, auth_time, issued_at)
         SELECT $1, $2, $3, $4::text, ${sqlInstant("c.t")} FROM (SELECT clock_timestamp() AS t) c
           WHERE ($4::text)::timestamptz >= c.t - make_interval(secs => $5)
             AND (SELECT count(*) FROM recent_login_issues
                    WHERE user_id = $3 AND auth_time = $4::text) < $6
         RETURNING 1`,
      [o.tenant, connection, o.user, row.auth_time, o.seconds, RECENT_LOGIN_LIMIT],
    );
    return r.rows.length > 0 ? connection : undefined;
  });
}

/** The tenant's marked connections, some of which may never have been issued. */
export async function recentLoginIssues(
  db: Pick<ControlDb, "read">,
  tenant: TenantId,
): Promise<ReadonlySet<string>> {
  const r = await db.read((tx) =>
    tx.query<{ connection: string }>(
      "SELECT connection FROM recent_login_issues WHERE tenant = $1",
      [tenant],
    ),
  );
  return new Set(r.rows.map((x) => x.connection));
}
