// The server's identity provider (docs/zh-CN/spec/06-cli.md §4.1 «Server mode configuration»; 02-architecture
// §12 «Identity provider»): the external login when its three settings are given, the built-in local
// accounts when none is. `server init` makes the chosen provider's tables in the control database
// and only those; `server start` opens them and makes none, so a provider changed afterwards needs
// `server init` run again with the new settings.

import {
  type DerivedKeys,
  ExternalIdentity,
  type ExternalLoginConfig,
  ExternalLoginError,
  type IdentityProvider,
  type ImportHolders,
  initExternalLogin,
  initLocalAccounts,
  LocalAccountsError,
  LocalIdentity,
  openExternalLogin,
  openLocalAccounts,
  readExternalLoginConfig,
  type ServerControlPlane,
  type TableFormats,
  type TenantPoolOptions,
} from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import type { ServerConfig } from "./server-config.ts";

/** How long a login of a local account lasts (05-surfaces §15 «The login page of local accounts»). */
export const LOCAL_LOGIN_MS = 12 * 60 * 60 * 1000;

/** The external login's settings refused: a login address or key file it cannot use. */
export class ServerIdentityRefused extends Error {
  override readonly name = "ServerIdentityRefused";
}

/**
 * The provider's tables are not in the control database (their format refused is the service's
 * `TableFormatError`).
 */
export class IdentityTablesRefused extends Error {
  override readonly name = "IdentityTablesRefused";
  readonly set: "accounts" | "external";
  readonly reason = "not_initialized" as const;
  constructor(set: IdentityTablesRefused["set"]) {
    super(`the ${set} tables are not there`);
    this.set = set;
  }
}

/**
 * The external login's configuration when its settings are given, read before the control
 * database is opened: a key file it cannot use refuses with nothing done (the message names the
 * variable and what is wrong, never a key). Undefined: the local accounts.
 */
export async function readIdentity(config: ServerConfig): Promise<ExternalLoginConfig | undefined> {
  if (config.identity === undefined) return undefined;
  try {
    return await readExternalLoginConfig({ ...config.identity, audience: config.publicUrl });
  } catch (e) {
    if (e instanceof ExternalLoginError) throw new ServerIdentityRefused(e.message);
    throw e;
  }
}

/** Makes the provider's tables when they are missing, checks their format when they are not. */
export async function initIdentityTables(
  db: ControlDatabase,
  external: ExternalLoginConfig | undefined,
  formats: TableFormats,
): Promise<void> {
  try {
    if (external !== undefined) await initExternalLogin(db, { format: formats.external });
    else await initLocalAccounts(db, { format: formats.accounts });
  } catch (e) {
    throw refusal(e) ?? e;
  }
}

/** The provider, over the tables `server init` made; none are made here. */
export async function openIdentity(o: {
  readonly db: ControlDatabase;
  readonly config: ServerConfig;
  readonly external: ExternalLoginConfig | undefined;
  readonly control: ServerControlPlane;
  readonly backend: TenantPoolOptions["backend"];
  readonly now: () => string;
  /** The local accounts' login form keys (`CursorKeys.derive(LOGIN_FORM_PURPOSE)`). */
  readonly formKeys: DerivedKeys;
  /** The control database's groups of tables, checked by the caller before. */
  readonly formats: TableFormats;
  /** The service's event log: the external login's sign-outs of unknown accounts, and failures. */
  readonly log?: (event: string, fields: Readonly<Record<string, string>>) => void;
  /** The tenants' holder locks, which a tenant's creation takes (02-architecture §5 «Creating a tenant»). */
  readonly holders?: ImportHolders;
}): Promise<IdentityProvider> {
  try {
    if (o.external !== undefined) {
      return new ExternalIdentity({
        logins: await openExternalLogin(o.db, { format: o.formats.external }),
        config: o.external,
        control: o.control,
        backend: o.backend,
        cell: o.config.cellName,
        cells: new Set([o.config.cellName]),
        trustEmail: o.config.trustVerifiedEmail === true,
        now: () => Date.parse(o.now()),
        ...(o.log === undefined ? {} : { log: o.log }),
        ...(o.holders === undefined ? {} : { holders: o.holders }),
      });
    }
    return new LocalIdentity({
      accounts: await openLocalAccounts(o.db, { format: o.formats.accounts }),
      loginMs: LOCAL_LOGIN_MS,
      origin: o.config.publicUrl,
      formKeys: o.formKeys,
      now: () => Date.parse(o.now()),
    });
  } catch (e) {
    throw refusal(e) ?? e;
  }
}

function refusal(e: unknown): IdentityTablesRefused | undefined {
  if (!(e instanceof LocalAccountsError) && !(e instanceof ExternalLoginError)) return undefined;
  switch (e.code) {
    case "accounts_not_initialized":
      return new IdentityTablesRefused("accounts");
    case "external_not_initialized":
      return new IdentityTablesRefused("external");
    default:
      return undefined;
  }
}
