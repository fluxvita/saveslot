// The two names a user fills in (`tenants.rename`, 04-contract section 17): the tenant's, for the
// people who get an invitation, and their own, for `Actor.name` (04-contract-types §1.6). In the
// control database only: neither is in the log or exported.

import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { TenantId, TenantNames, TenantNaming, UserId } from "./control-plane.ts";
import { CONTROL } from "./oauth-client.ts";

export const TENANT_NAME_MAX = 64;

/** The control database, as far as the names need it (the control plane, which has it, imports this). */
interface NamesDb {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

const frozen = (state: string | undefined) =>
  state === undefined || state === "deleting" || state === "purging";

function checked(params: Readonly<Record<string, unknown>>, param: "name" | "user_name") {
  const v = params[param];
  if (v === undefined || v === null) return v;
  // As a connection's name, but for the length, which is counted in code points.
  const ok = typeof v === "string" && v !== "" && v.trim() === v && !CONTROL.test(v);
  if (ok && [...v].length <= TENANT_NAME_MAX) return v;
  throw new ContractError("invalid_argument", `${param} is not a name`, {
    reason: "malformed",
    param,
  });
}

/** The parameters of `tenants.rename`: at least one; null clears it, one not given is left alone. */
export function renameParams(params: Readonly<Record<string, unknown>>): {
  readonly name?: string | null;
  readonly userName?: string | null;
} {
  for (const k of Object.keys(params)) {
    if (k !== "name" && k !== "user_name") {
      throw new ContractError("invalid_argument", `${k} is not a parameter`, {
        reason: "malformed",
        param: k,
      });
    }
  }
  const [name, userName] = [checked(params, "name"), checked(params, "user_name")];
  if (name === undefined && userName === undefined) {
    throw new ContractError("invalid_argument", "give name or user_name", {
      reason: "missing",
      param: "name",
    });
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(userName === undefined ? {} : { userName }),
  };
}

async function namesIn(tx: ReadTx, tenant: TenantId, user: UserId): Promise<TenantNames> {
  const r = await tx.query<{ name: string | null; user_name: string | null }>(
    `SELECT t.name, p.name AS user_name FROM tenants t
       LEFT JOIN principal_names p ON p.tenant = t.id AND p.principal = $2 WHERE t.id = $1`,
    [tenant, user],
  );
  const row = r.rows[0];
  return {
    ...(row?.name == null ? {} : { name: row.name }),
    ...(row?.user_name == null ? {} : { userName: row.user_name }),
  };
}

/** The names of `tenant` and of `user` in it. */
export const tenantNames = (
  db: Pick<NamesDb, "read">,
  tenant: TenantId,
  user: UserId,
): Promise<TenantNames> => db.read((tx) => namesIn(tx, tenant, user));

/** `tenants.rename`; the two as they are then. */
export async function renameTenant(
  db: NamesDb,
  tenant: TenantId,
  user: UserId,
  to: { readonly name?: string | null; readonly userName?: string | null },
): Promise<TenantNames> {
  return db.write(async (tx) => {
    // The directory row first (§12 «Lock order»): a deletion that went past it clears the names, and
    // none is to be written after.
    const t = await tx.query<{ state: string }>(
      "SELECT state FROM tenants WHERE id = $1 FOR NO KEY UPDATE",
      [tenant],
    );
    if (frozen(t.rows[0]?.state)) {
      throw new ContractError("unauthenticated", "the tenant is being deleted", {
        reason: "account_disabled",
      });
    }
    if (to.name !== undefined) {
      await tx.query("UPDATE tenants SET name = $2 WHERE id = $1", [tenant, to.name]);
    }
    if (to.userName === null) {
      await tx.query("DELETE FROM principal_names WHERE tenant = $1 AND principal = $2", [
        tenant,
        user,
      ]);
    } else if (to.userName !== undefined) {
      await tx.query(
        `INSERT INTO principal_names (tenant, principal, name) VALUES ($1, $2, $3)
           ON CONFLICT (tenant, principal) DO UPDATE SET name = EXCLUDED.name`,
        [tenant, user, to.userName],
      );
    }
    return namesIn(tx, tenant, user);
  });
}

export const tenantNaming = (db: NamesDb): TenantNaming => ({
  of: (tenant, user) => tenantNames(db, tenant, user),
  rename: (tenant, user, to) => renameTenant(db, tenant, user, to),
});

/** As the contract gives them. */
export const namesOut = (n: TenantNames): { name?: string; user_name?: string } => ({
  ...(n.name === undefined ? {} : { name: n.name }),
  ...(n.userName === undefined ? {} : { user_name: n.userName }),
});
