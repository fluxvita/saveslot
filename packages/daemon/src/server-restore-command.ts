// `saveslot server restore` (docs/zh-CN/spec/06-cli.md §4.1 «Operations commands for self-hosted servers»; 02-architecture
// §8 «After restoring a backup, a snapshot or an archived cold tenant, the restore process must be run»): after the deployer has put one tenant's database
// back from a backup, runs the restore flow on it before it serves again. The tenant is named by its
// ID (`--tenant`), or, with the built-in local accounts, by its account's name (`--user`): exactly
// one of the two. An account is looked up under the lock below, by name as `server user` finds one
// (a name no account can have is no account); a disabled one is restored all the same, disabling
// being about authentication only.
//
// Only while no server runs on the control database: the command tries the server-running lock and,
// held by a server, does nothing. It holds the lock until it ends, so a server started meanwhile
// does not start.
//
// Exit codes (06 §6.2): 2 for a usage error; 4 for a tenant the control database does not have, or
// an account that is not there; 5 for a configuration or a control database refused, `--user` with
// the external login configured, an account whose tenant is not made yet, or a tenant the flow
// cannot run on; 7 when the control database cannot be reached or a server is running on it.
//
// The output lists the connections the flow revoked again and those whose range it put back
// (03-deletion «Connection state: a restore does not undo revocations and range changes»), by name and ID; nothing when none.

import { parseArgs } from "node:util";
import {
  ConnectionStateError,
  layerFields,
  listLocalUsers,
  type OAuthStore,
  openControlPlane,
  openOAuthStore,
  RestoreError,
  raiseServerGeneration,
  restoreTenantFromBackup,
  type ServerControlPlane,
  ServerRestoreError,
  TableFormatError,
  type TenantId,
  tableFormats,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { cellBackend } from "./run-server.ts";
import { logLine, type ServerCommandIO, type ServerRestoreIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import { releaseServerLock, takeServerLock } from "./server-lock.ts";
import { refuseFormats, sayFormatRefused } from "./server-table-formats.ts";
import { openAccounts } from "./server-user-command.ts";
import { TEXTS } from "./texts.ts";

export type { ServerRestoreIO } from "./server-command-io.ts";

/** The tenant asked for, by its ID or by its local account's name. */
export type RestoreTarget = { readonly tenant: string } | { readonly user: string };

/** The tenant asked for, from `restore`'s arguments; a number is the exit code of a usage error. */
export function restoreTarget(
  rest: readonly string[],
  io: Pick<ServerCommandIO, "err">,
): RestoreTarget | number {
  let values: { tenant?: string[] | undefined; user?: string[] | undefined };
  try {
    ({ values } = parseArgs({
      args: [...rest],
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: {
        tenant: { type: "string", multiple: true },
        user: { type: "string", multiple: true },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    io.err(TEXTS.usage((e as Error).message));
    return 2;
  }
  const tenants = values.tenant ?? [];
  const users = values.user ?? [];
  // Exactly one of the two, once, not empty.
  if (tenants.length + users.length !== 1 || [...tenants, ...users][0] === "") {
    io.err(TEXTS.usage(TEXTS.server.restoreTakesTenant));
    return 2;
  }
  return tenants.length === 1 ? { tenant: tenants[0] as string } : { user: users[0] as string };
}

/** Runs the restore flow on the tenant `target` names; resolves with the exit code. */
export async function serverRestore(
  config: ServerConfig,
  target: RestoreTarget,
  io: ServerRestoreIO,
): Promise<number> {
  // The accounts are the external platform's: no names here to look up. Refused before anything is
  // opened, as `server user` is.
  if ("user" in target && config.identity !== undefined) {
    io.err(TEXTS.server.restoreUserExternal);
    return 5;
  }
  let db: ControlDatabase;
  try {
    db = await (io.openControl ?? ((at) => openControlDatabase(at.cell, at.database)))(
      config.control,
    );
  } catch {
    io.err(TEXTS.server.controlUnreachable);
    return 7;
  }
  try {
    if (!(await takeServerLock(db))) {
      io.err(TEXTS.server.restoreServerRunning);
      return 7;
    }
    try {
      return await restoreHeld(db, config, target, io);
    } finally {
      await releaseServerLock(db);
    }
  } finally {
    await db.close();
  }
}

async function restoreHeld(
  db: ControlDatabase,
  config: ServerConfig,
  target: RestoreTarget,
  io: ServerRestoreIO,
): Promise<number> {
  let control: ServerControlPlane;
  let tenant: TenantId;
  // Every group's format first, whatever the target: an older one is upgraded by `server start`
  // or `server init`, not by a restore, though it holds the server lock alone (02-architecture §8).
  const formats = tableFormats(io.tableFormats);
  const refused = await refuseFormats(db, formats, io);
  if (refused !== undefined) return refused;
  if ("user" in target) {
    const opened = await openAccounts(db, io);
    if (typeof opened === "number") return opened;
    control = opened.control;
    const account = (await listLocalUsers(opened.accounts)).find((u) => u.name === target.user);
    if (account === undefined) {
      io.err(TEXTS.server.restoreNoAccount(target.user));
      return 4;
    }
    // Not registered, or registered and not made: an add that stopped, finished by another add.
    const entry = await control.tenantOf(account.user);
    if (entry?.state !== "active") {
      io.err(TEXTS.server.restoreAccountTenantNotMade(target.user));
      return 5;
    }
    tenant = entry.id;
  } else {
    try {
      control = await openControlPlane(db, { format: formats.control });
    } catch (e) {
      if (e instanceof TableFormatError) return sayFormatRefused(e, io);
      if (!isCode(e, "control_not_initialized")) throw e;
      io.err(TEXTS.server.restoreControlNotReady);
      return 5;
    }
    tenant = target.tenant as TenantId;
  }
  // The lock is had alone: the server generation is raised, so that a server whose control
  // database's connection broke meanwhile does not serve on over the restored tenant
  // (02-architecture §7 «Break of the control database»).
  await raiseServerGeneration(db);

  // The OAuth tables, when there are any: the flow drops a revoked connection's refresh tokens.
  // Their format was checked with every group's above.
  const oauth: OAuthStore | undefined = await openOAuthStore(db, { format: formats.oauth }).catch(
    (e: unknown) => {
      if (isCode(e, "oauth_not_initialized")) return undefined;
      throw e;
    },
  );
  const warn = logLine(io);
  const backend = io.backend ?? cellBackend(config, warn, io.formatUpgrade);
  try {
    const r = await restoreTenantFromBackup({
      control,
      backend,
      tenant,
      now: (io.now ?? (() => new Date().toISOString()))(),
      ...(oauth === undefined ? {} : { oauth }),
      ...(config.appRole !== undefined ? { appRole: config.appRole } : {}),
      onPositionsPassedOver: (deletions) => {
        for (const d of deletions)
          warn("restore_positions_not_checked", {
            tenant,
            deletion: d.deletion,
            positions: String(d.positions),
          });
      },
      onPositionsLeftOut: (d) =>
        warn("restore_positions_left_out", {
          tenant,
          deletion: d.deletion,
          positions: String(d.positions),
        }),
      onRowsSettledAgain: (x) =>
        warn("rows_settled_again", { tenant, slot: x.slot, rows: String(x.rows) }),
      onDerivedBehind: (x) =>
        warn("derived_tables_behind", { tenant, slot: x.slot, tables: x.tables.join(",") }),
      onAppStorage: (app) => warn("app_storage_layer", layerFields(tenant, app)),
    });
    if ("user" in target) io.out(TEXTS.server.restoringAccount(target.user, tenant));
    io.out(TEXTS.server.restored(tenant, r));
    return 0;
  } catch (e) {
    if (e instanceof ServerRestoreError) {
      io.err(
        TEXTS.server.restoreTenantRefused(e.code, e.database, config.cell.user, e.restoreBegun),
      );
      return e.code === "unknown_tenant" ? 4 : 5;
    }
    if (e instanceof RestoreError) {
      io.err(restoreRefusal(e));
      return 5;
    }
    if (e instanceof ConnectionStateError) {
      io.err(TEXTS.server.restoreConnectionStateImpossible(e.principals, e.beforeWriting));
      return 5;
    }
    throw e;
  }
}

/** What `saveslot server restore` says of a refused restore flow: its code, deletions and search. */
export function restoreRefusal(e: RestoreError): string {
  return TEXTS.server.restoreFlowRefused(e.code, e.deletions, e.kind, e.beforeWriting, e.search);
}

function isCode(e: unknown, ...codes: string[]): boolean {
  const code = (e as { code?: unknown } | undefined)?.code;
  return typeof code === "string" && codes.includes(code);
}
