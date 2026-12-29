// The role restricted SQL's statements run as in server mode, when the conditions are met
// (02-architecture §7 «Restricted SQL on PostgreSQL»; 06-cli §4.1 `SAVESLOT_SQL_ROLE`): it may read
// the tables a statement can name, the business tables and the derived ones, and none of the
// kernel's others. A hardening behind the syntax tree's allowlist, not a boundary: a statement that
// got past the list could set the service's role back.
//
// The role belongs to the whole server; what it may read is granted in each tenant's database. A
// table made later is granted in the transaction making it (the kernel's `letReaderRead`); an
// opening grants what is missing: a tenant from before the role, a restored or an imported one,
// tables an older process made.

import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { type AppTx, ident, tolerating } from "./app-storage.ts";
import { sqlStateOf } from "./tenant-deletion.ts";

/** The role by default (06-cli §4.1 `SAVESLOT_SQL_ROLE`). */
export const DEFAULT_SQL_ROLE = "saveslot_sql";

/**
 * Whether a tenant's restricted SQL runs as the role, and when not, why: `no_role` (no role it may
 * set, and none it may make); `role_attributes` (the role is not `NOLOGIN` with no other
 * attribute, or is a member of another, whose privileges it would have); `error` (looking at it or
 * granting failed, with the SQLSTATE when there is one). It then runs as the service's role, as
 * without the setting.
 */
export type SqlRoleOpened =
  | { readonly enabled: true }
  | {
      readonly enabled: false;
      readonly why: "no_role" | "role_attributes" | "error";
      readonly sqlState?: string;
    };

interface State {
  /** The service's role may make roles. */
  readonly makes: boolean;
  readonly superuser: boolean;
  /** Undefined when there is no such role. */
  readonly role?: { readonly plain: boolean; readonly settable: boolean };
}

async function stateOf(tx: AppTx, role: string): Promise<State> {
  const r = await tx.query<{
    makes: boolean;
    superuser: boolean;
    plain: boolean | null;
    settable: boolean | null;
  }>(
    `SELECT me.rolcreaterole OR me.rolsuper AS makes, me.rolsuper AS superuser,
       NOT (r.rolcanlogin OR r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
         OR r.rolbypassrls OR EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid)) AS plain,
       pg_has_role(current_user, r.oid, 'SET') AS settable
     FROM pg_roles me LEFT JOIN pg_roles r ON r.rolname = $1
     WHERE me.rolname = current_user`,
    [role],
  );
  const x = r.rows[0];
  if (x === undefined) throw new Error("the current role is not readable");
  return {
    makes: x.makes,
    superuser: x.superuser,
    ...(x.plain !== null ? { role: { plain: x.plain, settable: x.settable === true } } : {}),
  };
}

/** The tables a statement can name that the role may not read, and whether it may use their schema. */
async function missing(tx: AppTx, role: string): Promise<{ usage: boolean; tables: string[] }> {
  const u = await tx.query<{ usage: boolean }>(
    "SELECT has_schema_privilege($1, 'public', 'USAGE') AS usage",
    [role],
  );
  const r = await tx.query<{ name: string }>(
    `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND c.relname ~ '^[td]_t[1-9][0-9]*_v[1-9][0-9]*$'
        AND NOT has_table_privilege($1, c.oid, 'SELECT')
      ORDER BY c.relname`,
    [role],
  );
  return { usage: u.rows[0]?.usage === true, tables: r.rows.map((x) => x.name) };
}

const verdict = (s: State): SqlRoleOpened =>
  s.role === undefined || !s.role.settable
    ? { enabled: false, why: "no_role" }
    : s.role.plain
      ? { enabled: true }
      : { enabled: false, why: "role_attributes" };

/**
 * Makes the role usable in the tenant's database, as far as the service's role may: made and
 * granted to it when it is not there, then what it may read. Nothing is written when nothing is
 * missing. Never fails: the tenant is served all the same, and the answer says why it has none.
 */
export async function openSqlRole(store: TenantStore, role: string): Promise<SqlRoleOpened> {
  try {
    const now = await store.read(async (tx) => {
      const state = await stateOf(tx, role);
      const can = verdict(state);
      if (!can.enabled) return { done: !(can.why === "no_role" && state.makes), as: can };
      const m = await missing(tx, role);
      return { done: m.usage && m.tables.length === 0, as: can };
    });
    if (now.done) return now.as;
    return await store.write(async (tx) => {
      let state = await stateOf(tx, role);
      // Two processes making it at once: the one that loses finds it made.
      if (state.role === undefined && state.makes)
        await tolerating(tx, `CREATE ROLE ${ident(role)} NOLOGIN`, ["42710", "23505"]);
      state = await stateOf(tx, role);
      if (state.role !== undefined && !state.role.settable && state.makes)
        await tolerating(tx, `GRANT ${ident(role)} TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`, [
          "42501",
          "23505",
        ]);
      const as = verdict(await stateOf(tx, role));
      if (!as.enabled) return as;
      const m = await missing(tx, role);
      if (!m.usage) await tx.query(`GRANT USAGE ON SCHEMA public TO ${ident(role)}`);
      if (m.tables.length > 0)
        await tx.query(
          `GRANT SELECT ON ${m.tables.map((t) => `public.${ident(t)}`).join(", ")} TO ${ident(role)}`,
        );
      return as;
    });
  } catch (e) {
    const sqlState = sqlStateOf(e);
    return { enabled: false, why: "error", ...(sqlState !== undefined ? { sqlState } : {}) };
  }
}

/** Tells `onMissing` at most once in `everyMs` for each tenant. */
export class MissingGrants {
  readonly #told = new Map<string, number>();
  readonly #onMissing: (tenant: string, missing: number) => void;
  readonly #everyMs: number;
  readonly #now: () => number;
  constructor(
    onMissing: (tenant: string, missing: number) => void,
    o: { readonly everyMs?: number; readonly now?: () => number } = {},
  ) {
    this.#onMissing = onMissing;
    this.#everyMs = o.everyMs ?? 60_000;
    this.#now = o.now ?? (() => performance.now());
  }
  tell(tenant: string, missing: number): void {
    const now = this.#now();
    for (const [t, at] of this.#told) if (now - at >= this.#everyMs) this.#told.delete(t);
    if (this.#told.has(tenant)) return;
    this.#told.set(tenant, now);
    this.#onMissing(tenant, missing);
  }
}
