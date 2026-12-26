// For this repository's own packages only (the entry in package.json is `./internal/local-home`): no part of
// what this package promises, and it may change or go in any release.
//
// What a local home says of itself without its storage: the tenant directory, and where the backup
// before an upgrade goes. The kernel is not loaded with it.

import { readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { OpenTenantStop } from "@fluxvita/saveslot-kernel";
import type { TenantId, UserId } from "../control-plane.ts";

/** 01-objects «How identifiers are written»: a prefix and 26 Crockford base-32 characters. */
const CROCKFORD_26 = "[0-9A-HJKMNP-TV-Z]{26}";
const TENANT_ID = new RegExp(`^tn_${CROCKFORD_26}$`);
const USER_ID = new RegExp(`^u_${CROCKFORD_26}$`);

/** Paths under the service's home directory (06-cli §3 «Step by step»). */
export const controlDir = (home: string): string => join(home, "control");
export const tenantFile = (home: string): string => join(controlDir(home), "tenant.json");

/** The local tenant directory: the one user, their tenant, and where its storage is. */
export interface TenantDirectory {
  readonly user: UserId;
  readonly tenant: TenantId;
  /** The tenant's data directory, an absolute path; `<home>/data` when the file names none. */
  readonly dataDir: string;
}

/** Why the local tenant cannot be opened or cannot serve. Stable codes, no paths, no user data. */
export type LocalTenantFailure =
  /** No readable `control/tenant.json`: the home was not initialized. */
  | "not_initialized"
  /** `control/tenant.json` is not of its form. */
  | "tenant_directory_corrupt"
  /** The tenant storage has no events: not created. */
  | "tenant_empty"
  | OpenTenantStop;

export class LocalTenantError extends Error {
  override readonly name = "LocalTenantError";
  readonly code: LocalTenantFailure;
  constructor(code: LocalTenantFailure, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Reads `control/tenant.json`: `{"format": 1, "user": "u_…", "tenant": "tn_…"}` and, when the data
 * directory is not `<home>/data`, `"data_dir"` with its absolute path; no other keys. A relative
 * or non-string `data_dir` is a corrupt directory, not a path to resolve against anything.
 */
export async function readTenantDirectory(home: string): Promise<TenantDirectory> {
  let text: string;
  try {
    text = await readFile(tenantFile(home), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new LocalTenantError("not_initialized", "the home has no tenant directory");
    }
    throw e;
  }
  const corrupt = () =>
    new LocalTenantError("tenant_directory_corrupt", "the tenant directory is not of its form");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw corrupt();
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw corrupt();
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => k !== "data_dir")
    .sort();
  if (keys.join(",") !== "format,tenant,user" || o["format"] !== 1) throw corrupt();
  // The default is resolved, so that a relative `home` gives an absolute path, not "corrupt".
  const dataDir = Object.hasOwn(o, "data_dir") ? o["data_dir"] : resolve(home, "data");
  if (typeof dataDir !== "string" || !isAbsolute(dataDir)) throw corrupt();
  const user = o["user"];
  const tenant = o["tenant"];
  if (typeof user !== "string" || !USER_ID.test(user)) throw corrupt();
  if (typeof tenant !== "string" || !TENANT_ID.test(tenant)) throw corrupt();
  return { user: user as UserId, tenant: tenant as TenantId, dataDir };
}

/** Where the backup before upgrading from format `from` goes: next to the home. */
export const upgradeBackupDir = (home: string, from: number): string => {
  const h = resolve(home);
  return join(dirname(h), `${basename(h)}.format-${from}-backup`);
};
