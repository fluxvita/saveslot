// The local mode's control plane (docs/zh-CN/spec/02-architecture.md §5 «Control-plane storage», «本机控制面用
// 文件»): files under `<home>/control`. `control/tenant.json` is the tenant directory, with its one
// tenant; `control/anchor.json` the anchor store (§8); `control/credentials.json` the credentials,
// held by the `Credentials` the service loads once the tenant is open, and given to this here.
//
// This is the control plane interface over the files the local mode already had; what it reads and
// writes, and when, is unchanged.

import { join } from "node:path";
import type { AnchorStore } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import type {
  ConnectionId,
  ControlPlane,
  CredentialEntry,
  PrincipalId,
  TenantEntry,
  TenantId,
  UserId,
} from "./control-plane.ts";
import {
  controlDir,
  LocalTenantError,
  type LocalTenantFailure,
  readTenantDirectory,
  type TenantDirectory,
  tenantFile,
} from "./internal/local-home.ts";
import { sameHash } from "./tokens.ts";

export {
  controlDir,
  LocalTenantError,
  type LocalTenantFailure,
  readTenantDirectory,
  type TenantDirectory,
  tenantFile,
};

export const anchorFile = (home: string): string => join(controlDir(home), "anchor.json");

/** The local credentials as this needs them: what `Credentials` (credentials.ts) has. */
export interface LocalCredentials {
  readonly sessionHash: string;
  connection(hash: string): ConnectionId | undefined;
  addConnection(hash: string, principal: ConnectionId): void;
  removePrincipals(principals: ReadonlySet<string>): number;
  setSession(hash: string): void;
}

const CONNECTION = /^ci_/;
const HASH = /^[0-9a-f]{64}$/;

export class LocalControlPlane implements ControlPlane {
  readonly #home: string;
  readonly #credentials: LocalCredentials | undefined;
  #anchors: AnchorStore | undefined;

  /** The control plane of `home`; credentials only once they are loaded (the tenant is open). */
  constructor(home: string, credentials?: LocalCredentials) {
    this.#home = home;
    this.#credentials = credentials;
  }

  /**
   * The anchor store, opened when first used: opening it lists `control/`, which a home not
   * initialized does not have; that home is `not_initialized` (read from the tenant directory), not
   * an error of the listing.
   */
  get anchors(): AnchorStore {
    this.#anchors ??= openFileAnchorStore(anchorFile(this.#home));
    return this.#anchors;
  }

  /** The tenant directory, read again on each call (`readTenantDirectory`). */
  directory(): Promise<TenantDirectory> {
    return readTenantDirectory(this.#home);
  }

  async tenant(id: TenantId): Promise<TenantEntry | undefined> {
    const d = await this.directory();
    return d.tenant === id ? entryOf(d) : undefined;
  }

  async tenantOf(owner: UserId): Promise<TenantEntry | undefined> {
    const d = await this.directory();
    return d.user === owner ? entryOf(d) : undefined;
  }

  /** A session's hash is the one user's, of the one tenant; a connection's is the file's. */
  async credential(hash: string): Promise<CredentialEntry | undefined> {
    // Only a hash as it is computed: anything else is no credential, as in the server mode.
    if (!HASH.test(hash)) return undefined;
    const c = this.#loaded();
    const d = await this.directory();
    if (sameHash(hash, c.sessionHash)) {
      return { hash, kind: "session", principal: d.user, tenant: d.tenant };
    }
    const principal = c.connection(hash);
    return principal === undefined
      ? undefined
      : { hash, kind: "connection", principal, tenant: d.tenant };
  }

  /** A session's hash replaces the one there is; a connection's is added. Local ones never expire. */
  async putCredential(e: CredentialEntry): Promise<void> {
    const c = this.#loaded();
    const d = await this.directory();
    if (e.tenant !== d.tenant) throw new Error("not the local tenant");
    if (e.expiresAt !== undefined) throw new Error("local credentials do not expire");
    if (e.grant !== undefined) throw new Error("local credentials come from no grant");
    if (e.kind === "session") {
      if (e.principal !== d.user) throw new Error("not the local user");
      c.setSession(e.hash);
    } else {
      if (!CONNECTION.test(e.principal)) throw new Error("not a connection instance");
      c.addConnection(e.hash, e.principal as ConnectionId);
    }
  }

  /**
   * The connection tokens of these principals go; the one session is replaced, never removed, so
   * asking for sessions only is refused rather than answered with none gone.
   */
  async removeCredentials(
    tenant: TenantId,
    principals: ReadonlySet<PrincipalId>,
    opts: { readonly kind?: "session" | "connection" } = {},
  ): Promise<number> {
    const c = this.#loaded();
    if (tenant !== (await this.directory()).tenant) throw new Error("not the local tenant");
    if (opts.kind === "session") throw new Error("the local session is replaced, never removed");
    return c.removePrincipals(principals);
  }

  #loaded(): LocalCredentials {
    if (this.#credentials === undefined) throw new Error("the local credentials are not loaded");
    return this.#credentials;
  }
}

function entryOf(d: TenantDirectory): TenantEntry {
  return {
    id: d.tenant,
    owner: d.user,
    ref: { kind: "pglite", dir: d.dataDir },
    state: "active",
  };
}
