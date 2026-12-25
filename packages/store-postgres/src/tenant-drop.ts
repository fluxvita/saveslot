// A whole tenant's deletion, the PostgreSQL side (docs/zh-CN/spec/02-architecture.md §9
// «Deleting a whole tenant (server mode)», step ③; §7 «How residue is cleaned up»): the tenant's databases dropped, its own,
// its staging database and its `log.reconcile` scratch database, then the instance's step of the
// residue clean-up on its cell.
//
// A drop cannot be undone, so each name is checked against what the tenant's databases can be
// called, as an import's discard checks its own (./discard.ts): the tenant's database name, a
// staging database of its shape, and the scratch database of either. No `FORCE`: a database another
// process still has a connection to is left, and the deletion tries again at its next round (that
// process closes it at its next use, the directory row then `purging`).

import {
  type ClusterIdentity,
  clusterIdentityOn,
  DATABASE_NAME,
  SERVER_DATABASES,
} from "./backend.ts";
import { Connection, Gone, type PostgresCell, Refused } from "./connection.ts";
import { stagingDatabaseShape } from "./discard.ts";
import { PostgresStoreError } from "./errors.ts";
import { withDropTurn } from "./maintenance.ts";

/** The suffix of a tenant's `log.reconcile` scratch database (02-architecture §3). */
const SCRATCH_SUFFIX = "_reconcile";

/**
 * What a whole tenant's drop is given: the tenant's own database name (the server mode's
 * `databaseOf`), the database the directory names now, and its staging database when it has one.
 */
export interface TenantDrop {
  readonly tenantDatabase: string;
  readonly database: string;
  readonly staging?: string;
}

/**
 * The databases a whole tenant's deletion drops, in order: the staging database and its scratch
 * one, then the database the directory names and its scratch one; and the scratch one of the tenant's
 * own name, which a replay comparison is made under whatever database the directory names since (an
 * import's swap can leave the staging one there, and nothing else naming the first). Each must be the tenant's own
 * name or a staging database of its shape (an import's swap exchanges the two); else refused
 * (`discard_refused`), nothing dropped.
 */
export function tenantDatabases(o: TenantDrop): readonly string[] {
  const named = (n: string) => DATABASE_NAME.test(n) && !SERVER_DATABASES.includes(n);
  const own = (n: string) =>
    named(o.tenantDatabase) &&
    named(n) &&
    (n === o.tenantDatabase || stagingDatabaseShape(o.tenantDatabase).test(n));
  if (
    !own(o.database) ||
    (o.staging !== undefined && (!own(o.staging) || o.staging === o.database))
  ) {
    throw new PostgresStoreError("discard_refused", "the database is not one of the tenant's");
  }
  const out: string[] = [];
  for (const n of o.staging === undefined ? [o.database] : [o.staging, o.database]) {
    out.push(`${n}${SCRATCH_SUFFIX}`, n);
  }
  const scratch = `${o.tenantDatabase}${SCRATCH_SUFFIX}`;
  if (!out.includes(scratch)) out.unshift(scratch);
  // A scratch name past PostgreSQL's 63 bytes is no database there can be.
  return out.filter((n) => DATABASE_NAME.test(n));
}

/**
 * Whether a server is the one the tenant's databases were on: asked of the very connection a step is about
 * to act on. The cell's address can come to lead to another server (a name resolved anew, an
 * instance made again empty), where a database not there says nothing of the tenant's.
 */
export type SameServer = (server: ClusterIdentity) => "same" | NotSame;

/** Another server; or the one looked for is known by a system identifier this one does not give. */
export type NotSame = "other_server" | "identity_unreadable";

/**
 * Drops the tenant's databases on `cell` (`tenantDatabases`), each not there taken as dropped; on a
 * server that is not `same`, none, and why. One still connected to (55006) or the cell out of reach fails, the ones before it dropped: the
 * caller stays at this step and tries again.
 */
export async function dropTenantDatabases(
  cell: PostgresCell,
  o: TenantDrop,
  same: SameServer,
): Promise<"dropped" | NotSame> {
  const names = tenantDatabases(o);
  // The process's one connection for drops to the maintenance database (./maintenance.ts).
  return withDropTurn(async () => {
    const c = await Connection.connect(cell, cell.maintenanceDatabase ?? "postgres");
    try {
      const on = same(await clusterIdentityOn(c, cell));
      if (on !== "same") return on;
      for (const n of names) await c.run(`DROP DATABASE IF EXISTS "${n}"`);
      return "dropped";
    } finally {
      await c.end().catch(() => {});
    }
  });
}

/**
 * The databases on `cell` of a tenant's name: its own and any whose name goes on from it, a staging or a scratch
 * one (`tenantDatabases`), read from the catalog on one connection with which server that is; when
 * it is the one `same` looks for or not known not to be, that. `beyond`: those a drop of `o` does not name.
 */
export async function tenantDatabasesOn(
  cell: PostgresCell,
  o: TenantDrop,
  same: SameServer,
): Promise<
  | "same"
  | "identity_unreadable"
  | {
      readonly server: ClusterIdentity;
      readonly names: readonly string[];
      readonly beyond: readonly string[];
    }
> {
  const drops = tenantDatabases(o);
  return withDropTurn(async () => {
    const c = await Connection.connect(cell, cell.maintenanceDatabase ?? "postgres");
    try {
      const server = await clusterIdentityOn(c, cell);
      const on = same(server);
      if (on !== "other_server") return on;
      const r = await c.run(
        "SELECT datname::text AS name FROM pg_database WHERE datname = $1 OR starts_with(datname::text, $1 || '_') ORDER BY 1",
        [o.tenantDatabase],
      );
      const names = r.rows.map((x) => (x as { name: string }).name);
      return { server, names, beyond: names.filter((n) => !drops.includes(n)) };
    } finally {
      await c.end().catch(() => {});
    }
  });
}

/** What the instance's step of the residue clean-up needs, missing (02-architecture §7). */
export type InstanceResidueGrant = "pg_checkpoint" | "pg_switch_wal" | "wal_recycle";

/**
 * The instance's step of the residue clean-up after a whole tenant's databases are dropped
 * (02-architecture §7 «How residue is cleaned up», step 5, the instance running as step 6 says): `CHECKPOINT`,
 * `pg_switch_wal()`, two more `CHECKPOINT`s, on the cell's maintenance database. Only the two grants
 * it uses and `wal_recycle` are looked at; missing any, nothing is run and what is missing is
 * given (`missing`), not retried. On a server that is not `same`, nothing is run either. A
 * statement that fails otherwise throws: the caller tries again.
 */
export async function instanceResidue(
  cell: PostgresCell,
  same: SameServer,
): Promise<
  | { readonly done: true }
  | { readonly missing: readonly InstanceResidueGrant[] }
  | { readonly waits: NotSame }
> {
  return withDropTurn(async () => {
    const c = await Connection.connect(cell, cell.maintenanceDatabase ?? "postgres");
    try {
      const on = same(await clusterIdentityOn(c, cell));
      if (on !== "same") return { waits: on };
      const r = (
        await c.run(
          `SELECT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
               OR (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pg_checkpoint')
                   AND pg_has_role(current_user, 'pg_checkpoint', 'usage')) AS pg_checkpoint,
             has_function_privilege(current_user, 'pg_catalog.pg_switch_wal()', 'EXECUTE') AS pg_switch_wal,
             current_setting('wal_recycle') = 'off' AS wal_recycle`,
          [],
        )
      ).rows[0] as Record<InstanceResidueGrant, boolean>;
      const missing = (["pg_checkpoint", "pg_switch_wal", "wal_recycle"] as const).filter(
        (g) => r[g] !== true,
      );
      if (missing.length > 0) return { missing };
      for (const sql of ["CHECKPOINT", "SELECT pg_switch_wal()", "CHECKPOINT", "CHECKPOINT"]) {
        try {
          await c.run(sql);
        } catch (e) {
          // Refused for want of a grant after all (revoked meanwhile): not done, as missing.
          if (e instanceof Refused && e.sqlState === "42501") {
            return { missing: [sql.includes("switch") ? "pg_switch_wal" : "pg_checkpoint"] };
          }
          throw e;
        }
      }
      return { done: true };
    } finally {
      await c.end().catch(() => {});
    }
  });
}

/** Whether an error of a drop or a connection is the database's not being there (3D000). */
export const databaseMissing = (e: unknown): boolean =>
  (e instanceof Gone || e instanceof Refused || e instanceof PostgresStoreError) &&
  e.sqlState === "3D000";

/** The store's codes of a connection that could not be made or ended (./backend.ts). */
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  "connection_failed",
  "connection_lost",
  "commit_unknown",
]);

/** Whether an error is a connection the server never answered: could not be made, with no SQLSTATE. */
export const noAnswer = (e: unknown): boolean =>
  (e instanceof Gone || (e instanceof PostgresStoreError && e.code === "connection_failed")) &&
  e.sqlState === undefined;

/**
 * Whether an error is the database or the server out of reach: a connection that could not be
 * made or was ended (class 08, the shutdowns of class 57), or refused as too many (53300). A whole
 * tenant's deletion waits for its next round on these and does not log them (02-architecture §9
 * «The service log»).
 */
export const outOfReach = (e: unknown): boolean => {
  if (e instanceof Gone) return true;
  if (e instanceof PostgresStoreError && CONNECTION_CODES.has(e.code)) return true;
  const s = (e as { sqlState?: unknown } | null)?.sqlState;
  return (
    typeof s === "string" &&
    (s.startsWith("08") || ["57P01", "57P02", "57P03", "53300"].includes(s))
  );
};
