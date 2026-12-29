// A database owned by a role of its own that is no superuser, on the test server
// (SAVESLOT_TEST_POSTGRES_URL), for tests of what a service's role may and may not do: a
// superuser passes every privilege check, so the server's own user tells nothing. Roles belong to
// the server, not to a database: their names carry the run's prefix, and `drop` removes the
// database and every role the test made.

import type { TenantStore } from "../../kernel/src/index.ts";
import { BUILTIN_LOCALE, PostgresBackend } from "../../store-postgres/src/backend.ts";
import { Connection, type PostgresCell } from "../../store-postgres/src/connection.ts";
import {
  cellFromEnv,
  sqlOn,
  testDatabase,
} from "../../store-postgres/src/testing/server.fixture.ts";

/** A transaction's statements, as a store's transaction runs them. */
export interface RoleTx {
  query<R = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: R[] }>;
}

export interface RoleDatabase {
  /** The role's name, and the database's. */
  readonly role: string;
  readonly database: string;
  /** The database opened as a tenant's store, as the role (made with `tenant`). */
  openStore(): Promise<TenantStore>;
  /** Runs `fn` in one transaction as the role, committed when it returns. */
  asRole<T>(fn: (tx: RoleTx) => Promise<T>): Promise<T>;
  /** The same, on a second database the role owns (made at the first call): another tenant. */
  asRoleOnSecond<T>(fn: (tx: RoleTx) => Promise<T>): Promise<T>;
  /** Runs `fn` in one transaction as the server's own user, on the database. */
  asServerTx<T>(fn: (tx: RoleTx) => Promise<T>): Promise<T>;
  /** One statement as the server's own user, on the database. */
  asServer(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ readonly rows: Record<string, unknown>[] }>;
  /** Drops the database, then the role and `others` (roles the test made besides). */
  drop(others?: readonly string[]): Promise<void>;
}

/** The test server's cell; throws when SAVESLOT_TEST_POSTGRES_URL names none. */
function serverCell(): PostgresCell {
  const cell = cellFromEnv();
  if (cell === undefined) throw new Error("SAVESLOT_TEST_POSTGRES_URL names no server");
  return cell;
}

/**
 * A backend whose one cell is the test server, connected to as `login`, and one statement on a
 * database of it as the server's own user: for a pool of server tenants under a role of its own.
 */
export function serverAs(login: string): {
  readonly backend: PostgresBackend;
  readonly asServer: (
    database: string,
    text: string,
  ) => Promise<{ readonly rows: Record<string, unknown>[] }>;
} {
  const server = serverCell();
  return {
    backend: new PostgresBackend({ cells: { c: { ...server, user: login } } }),
    asServer: async (database, text) =>
      (await sqlOn(server, database, text)) as { rows: Record<string, unknown>[] },
  };
}
/** Where a role is made or dropped: the server's maintenance database. */
export const maintenanceDatabase = (): string => serverCell().maintenanceDatabase ?? "postgres";

/** A role name of this run: the run's prefix and `rest`. */
export const roleName = (rest: string): string => testDatabase(rest);

/**
 * Makes a login role `name` with `CREATEDB` (and `CREATEROLE` when asked) and a database it owns,
 * on the test server. The server lets it connect without a password, as it lets its own user.
 */
export async function roleDatabase(o: {
  readonly name: string;
  readonly createrole: boolean;
  /** The database made as a tenant's is, for a storage backend to open it. */
  readonly tenant?: boolean;
}): Promise<RoleDatabase> {
  const server = serverCell();
  const maintenance = server.maintenanceDatabase ?? "postgres";
  const role = roleName(o.name);
  const database = role;
  const q = (s: string) => `"${s.replaceAll('"', '""')}"`;
  await sqlOn(
    server,
    maintenance,
    `CREATE ROLE ${q(role)} LOGIN CREATEDB${o.createrole ? " CREATEROLE" : ""}`,
  );
  const as = o.tenant
    ? ` TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE '${BUILTIN_LOCALE}' LOCALE 'C'`
    : "";
  await sqlOn(server, maintenance, `CREATE DATABASE ${q(database)} OWNER ${q(role)}${as}`);
  const cell: PostgresCell = { ...server, user: role };
  const second = `${database}_b`;
  let secondMade = false;
  const asRoleOn = async <T>(
    on: string,
    fn: (tx: RoleTx) => Promise<T>,
    as: PostgresCell = cell,
  ): Promise<T> => {
    const c = await Connection.connect(as, on);
    try {
      await c.run("BEGIN");
      try {
        const out = await fn({
          query: async (text, params) => (await c.run(text, params as never)) as never,
        });
        await c.run("COMMIT");
        return out;
      } catch (e) {
        await c.run("ROLLBACK").catch(() => {});
        throw e;
      }
    } finally {
      await c.end();
    }
  };
  return {
    role,
    database,
    openStore: () =>
      new PostgresBackend({ cells: { c: cell } }).open(
        { kind: "postgres", cell: "c", database },
        { create: true },
      ),
    asRole: (fn) => asRoleOn(database, fn),
    async asRoleOnSecond(fn) {
      if (!secondMade) {
        await sqlOn(server, maintenance, `CREATE DATABASE ${q(second)} OWNER ${q(role)}`);
        secondMade = true;
      }
      return asRoleOn(second, fn);
    },
    asServerTx: (fn) => asRoleOn(database, fn, server),
    async asServer(text, params) {
      return (await sqlOn(server, database, text, params as never)) as never;
    },
    async drop(others = []) {
      for (const d of [database, second])
        await sqlOn(server, maintenance, `DROP DATABASE IF EXISTS ${q(d)} WITH (FORCE)`);
      for (const r of [...others, role]) {
        // A role the test made may own nothing elsewhere: what it owned went with the database.
        await sqlOn(server, maintenance, `DROP ROLE IF EXISTS ${q(r)}`);
      }
    },
  };
}
