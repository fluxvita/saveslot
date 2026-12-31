// `saveslot server user add | list | disable | enable | passwd` (docs/zh-CN/spec/06-cli.md §4.1
// «Operations commands for self-hosted servers»): the deployer's commands for the built-in local accounts, on the control
// database, through the local accounts' own operations (service's local-accounts.ts). There is no
// sign-up: an account is made here or by `server init --user`.
//
// - `add <name>` makes the account and its tenant.
// - `list` gives each account's name, state and tenant, by name.
// - `disable <name>` / `enable <name>` change its state. A disable ends its sign-ins, in the same
//   transaction; while disabled, every credential of its tenant is refused at authentication. No
//   connection is revoked, nothing written to its log.
// - `passwd <name>` sets its password through `setLocalPassword`, which ends its web logins and user
//   sessions in the same transaction (and refreshes of sessions granted until now); its connections
//   keep authenticating.
//
// With the external login configured, the accounts are the platform's: only `disable` and
// `enable` work, on an account named by its subject (the account ID the platform gives) and the
// configured issuer (`--subject <sub> [--issuer <iss>]`), through `disableExternalUser` /
// `enableExternalUser`; every other subcommand, and a name, is refused before the control database
// is opened. `--subject` without the external login is a usage error. The password is read before
// the database is opened, too (./server-password.ts). They do not take the server-running lock: the
// server reads these tables on each request, so they work while it runs.
//
// Exit codes (06 §6.2): 2 for a usage error or a password file refused; 4 for an account that is
// not there; 5 for a configuration refused, the external login configured, the tables missing or of
// another format, a name taken or not valid, a password not valid; 7 when the control database
// cannot be reached; 8 with no terminal and no password file; 130 at Ctrl-C at the prompt.

import { parseArgs } from "node:util";
import {
  addLocalUser,
  ControlPlaneError,
  controlImportHolders,
  disableExternalUser,
  disableLocalUser,
  ExternalLoginError,
  enableExternalUser,
  enableLocalUser,
  type LocalAccounts,
  LocalAccountsError,
  listLocalUsers,
  openControlPlane,
  openExternalLogin,
  openLocalAccounts,
  type ServerControlPlane,
  ServerTenantError,
  setLocalPassword,
  TableFormatError,
  tableFormats,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { cellBackend } from "./run-server.ts";
import { logLine, type ServerRestoreIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import {
  openControllingTerminal,
  PasswordFileRefused,
  PasswordInterrupted,
  PasswordsDiffer,
  type PasswordTerminal,
  passwordFromFile,
  passwordFromTerminal,
} from "./server-password.ts";
import { refuseFormats, sayFormatRefused } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

export type UserTarget =
  | { readonly sub: "add" | "passwd"; readonly name: string; readonly passwordFile?: string }
  | { readonly sub: "disable" | "enable"; readonly name: string }
  /** An account of the external login, by its subject and issuer (the configured one if none). */
  | {
      readonly sub: "disable" | "enable";
      readonly external: { readonly subject: string; readonly issuer?: string };
    }
  | { readonly sub: "list" };

const USER_SUBCOMMANDS = ["add", "list", "disable", "enable", "passwd"] as const;

/** The subcommand asked for, from `user`'s arguments; a number is the exit code of a usage error. */
export function userTarget(
  rest: readonly string[],
  io: Pick<ServerRestoreIO, "err">,
): UserTarget | number {
  const [sub, ...args] = rest;
  if (sub === undefined || !(USER_SUBCOMMANDS as readonly string[]).includes(sub)) {
    io.err(TEXTS.usage(TEXTS.server.userUsage));
    return 2;
  }
  const takesPassword = sub === "add" || sub === "passwd";
  let values: {
    "password-file"?: string[] | undefined;
    subject?: string[] | undefined;
    issuer?: string[] | undefined;
  };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args,
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: {
        "password-file": { type: "string", multiple: true },
        subject: { type: "string", multiple: true },
        issuer: { type: "string", multiple: true },
      },
      strict: true,
      allowPositionals: true,
    }));
  } catch (e) {
    io.err(TEXTS.usage((e as Error).message));
    return 2;
  }
  const files = values["password-file"] ?? [];
  if (!takesPassword && files.length > 0) {
    io.err(TEXTS.usage(TEXTS.server.userUsage));
    return 2;
  }
  if (files.length > 1 || files[0] === "") {
    io.err(TEXTS.usage(TEXTS.server.passwordFileOnce));
    return 2;
  }
  // An external account: --subject, once, with --issuer at most once; disable and enable only.
  const subjects = values.subject ?? [];
  const issuers = values.issuer ?? [];
  if (subjects.length > 0 || issuers.length > 0) {
    const external = sub === "disable" || sub === "enable";
    if (
      !external ||
      positionals.length > 0 ||
      subjects.length !== 1 ||
      subjects[0] === "" ||
      issuers.length > 1 ||
      issuers[0] === ""
    ) {
      io.err(TEXTS.usage(TEXTS.server.userUsage));
      return 2;
    }
    return {
      sub,
      external: {
        subject: subjects[0] as string,
        ...(issuers[0] !== undefined ? { issuer: issuers[0] } : {}),
      },
    };
  }
  if (sub === "list") {
    if (positionals.length > 0) {
      io.err(TEXTS.usage(TEXTS.server.userUsage));
      return 2;
    }
    return { sub };
  }
  const name = positionals.length === 1 ? positionals[0] : undefined;
  if (name === undefined || name === "") {
    io.err(TEXTS.usage(TEXTS.server.userTakesName(sub)));
    return 2;
  }
  if (sub === "add" || sub === "passwd") {
    return { sub, name, ...(files[0] !== undefined ? { passwordFile: files[0] } : {}) };
  }
  return { sub: sub as "disable" | "enable", name };
}

/** Where a new password comes from: a file, or the terminal. */
export type PasswordSource = { readonly file: string } | { readonly terminal: PasswordTerminal };

/** The source to read a password from; undefined, said on stderr, when there is none (exit 8). */
export function passwordSource(
  file: string | undefined,
  io: Pick<ServerRestoreIO, "err" | "terminal">,
): PasswordSource | undefined {
  if (file !== undefined) return { file };
  const terminal = (io.terminal ?? openControllingTerminal)();
  if (terminal === undefined) {
    io.err(TEXTS.server.noPasswordSource);
    return undefined;
  }
  return { terminal };
}

/**
 * The password from `source`; a number is the exit code it was refused with, said on stderr with
 * what was left (`after`). The terminal is left open: its opener closes it.
 */
export async function readPassword(
  source: PasswordSource,
  io: Pick<ServerRestoreIO, "err">,
  after: string = TEXTS.server.nothingDone,
): Promise<string | number> {
  try {
    if ("file" in source) return await passwordFromFile(source.file);
    return await passwordFromTerminal(source.terminal);
  } catch (e) {
    if (e instanceof PasswordFileRefused) {
      io.err(TEXTS.server.passwordFileRefused(e.code));
      return 2;
    }
    if (e instanceof PasswordsDiffer) {
      io.err(TEXTS.server.passwordsDiffer(after));
      return 2;
    }
    if (e instanceof PasswordInterrupted) {
      io.err(TEXTS.server.passwordInterrupted(after));
      return 130;
    }
    throw e;
  }
}

/**
 * The control plane and the local accounts of `db`, their tables checked; a number is the exit
 * code they were refused with (5), said on stderr.
 */
export async function openAccounts(
  db: ControlDatabase,
  io: Pick<ServerRestoreIO, "err" | "tableFormats">,
): Promise<
  | {
      readonly db: ControlDatabase;
      readonly control: ServerControlPlane;
      readonly accounts: LocalAccounts;
    }
  | number
> {
  // Every group's format first: older ones are upgraded by `server start` or `server init`, with
  // no server running, never here (02-architecture §8).
  const formats = tableFormats(io.tableFormats);
  const refused = await refuseFormats(db, formats, io);
  if (refused !== undefined) return refused;
  let control: ServerControlPlane;
  try {
    control = await openControlPlane(db, { format: formats.control });
  } catch (e) {
    if (e instanceof TableFormatError) return sayFormatRefused(e, io);
    if (!(e instanceof ControlPlaneError) || e.code !== "control_not_initialized") throw e;
    io.err(TEXTS.server.startRefused("control", "not_initialized"));
    return 5;
  }
  try {
    return { db, control, accounts: await openLocalAccounts(db, { format: formats.accounts }) };
  } catch (e) {
    if (e instanceof TableFormatError) return sayFormatRefused(e, io);
    if (!(e instanceof LocalAccountsError) || e.code !== "accounts_not_initialized") throw e;
    io.err(TEXTS.server.startRefused("accounts", "not_initialized"));
    return 5;
  }
}

/** An account operation refused: said on stderr, with what was left (`after`); its exit code. */
export function accountRefused(
  e: LocalAccountsError,
  name: string,
  io: Pick<ServerRestoreIO, "err">,
  after: string = TEXTS.server.nothingDone,
) {
  io.err(TEXTS.server.accountRefused(e.code, name, after));
  return e.code === "unknown_user" ? 4 : 5;
}

/**
 * Makes `name`'s account and its tenant in the configured cell, the tenant's steps under its holder
 * lock (02-architecture §5 «Creating a tenant»): a whole tenant's deletion dropping a database holds
 * it, so a tenant is not made again in a database just dropped.
 */
export async function addUser(
  config: ServerConfig,
  opened: {
    readonly db: ControlDatabase;
    readonly control: ServerControlPlane;
    readonly accounts: LocalAccounts;
  },
  name: string,
  password: string,
  io: Pick<ServerRestoreIO, "backend" | "now" | "err" | "formatUpgrade" | "openControl">,
) {
  const openControl = io.openControl ?? ((at) => openControlDatabase(at.cell, at.database));
  return await addLocalUser(opened.accounts, {
    control: opened.control,
    holders: controlImportHolders({ db: opened.db, open: () => openControl(config.control) }),
    backend: io.backend ?? cellBackend(config, logLine(io), io.formatUpgrade),
    name,
    password,
    cell: config.cellName,
    cells: new Set([config.cellName]),
    now: (io.now ?? (() => new Date().toISOString()))(),
  }).catch((e: unknown) => {
    // The account is there, its tenant being deleted before it was ever finished.
    if (e instanceof ServerTenantError && e.code === "tenant_frozen") {
      throw new LocalAccountsError("tenant_deleting", "the account's tenant is being deleted");
    }
    throw e;
  });
}

/** Runs `saveslot server user …` as `target` asks; resolves with the exit code. */
export async function serverUser(
  config: ServerConfig,
  target: UserTarget,
  io: ServerRestoreIO,
): Promise<number> {
  // The accounts are the external platform's: only disable and enable by subject; anything else
  // refused before anything is opened or asked.
  if (config.identity !== undefined) {
    if (!("external" in target)) {
      io.err(TEXTS.server.userExternal);
      return 5;
    }
    return externalUser(config, config.identity.issuer, target, io);
  }
  if ("external" in target) {
    io.err(TEXTS.usage(TEXTS.server.userSubjectLocal));
    return 2;
  }
  let password: string | undefined;
  if (target.sub === "add" || target.sub === "passwd") {
    const source = passwordSource(target.passwordFile, io);
    if (source === undefined) return 8;
    let read: string | number;
    try {
      read = await readPassword(source, io);
    } finally {
      if ("terminal" in source) source.terminal.close();
    }
    if (typeof read === "number") return read;
    password = read;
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
    const opened = await openAccounts(db, io);
    if (typeof opened === "number") return opened;
    try {
      switch (target.sub) {
        case "add": {
          const { tenant } = await addUser(config, opened, target.name, password as string, io);
          io.out(TEXTS.server.userAdded(target.name, tenant));
          return 0;
        }
        case "list": {
          const users = await listLocalUsers(opened.accounts);
          if (users.length === 0) {
            io.out(TEXTS.server.userNone);
            return 0;
          }
          const rows = await Promise.all(
            users.map(async (u) => {
              const t = await opened.control.tenantOf(u.user);
              // A whole tenant's deletion's state after the ID: its entry gives the state before it.
              const tenant =
                t?.state !== "active"
                  ? TEXTS.server.userNoTenant
                  : t.deletion === undefined
                    ? t.id
                    : `${t.id} (${t.deletion.state})`;
              return [u.name, u.state, tenant];
            }),
          );
          const width = Math.max(...rows.map((r) => r[0]?.length ?? 0));
          for (const [name, state, tenant] of rows) {
            io.out(`${(name ?? "").padEnd(width)}  ${(state ?? "").padEnd(8)}  ${tenant}`);
          }
          return 0;
        }
        case "disable":
          io.out(
            TEXTS.server.userDisabled(
              target.name,
              await disableLocalUser(opened.accounts, { name: target.name, now: nowOf(io) }),
            ),
          );
          return 0;
        case "enable":
          await enableLocalUser(opened.accounts, { name: target.name, now: nowOf(io) });
          io.out(TEXTS.server.userEnabled(target.name));
          return 0;
        case "passwd":
          // Only through the accounts' own operation: it ends the web logins and user sessions.
          await setLocalPassword(opened.accounts, {
            name: target.name,
            password: password as string,
            now: nowOf(io),
          });
          io.out(TEXTS.server.passwordChanged(target.name));
          return 0;
      }
    } catch (e) {
      if (e instanceof LocalAccountsError)
        return accountRefused(e, "name" in target ? target.name : "", io);
      throw e;
    }
  } finally {
    await db.close();
  }
}

const nowOf = (io: Pick<ServerRestoreIO, "now">): string =>
  (io.now ?? (() => new Date().toISOString()))();

/**
 * `user disable|enable --subject <sub> [--issuer <iss>]` with the external login configured: the
 * account's state (02-architecture §12 «Extension points» `userState`), and its sign-ins ended; no
 * connection revoked, nothing written to its log. Exit codes as for the local accounts: 4 for an account not there, 5 for the external
 * login's tables missing or of another format, 7 for the control database out of reach.
 */
async function externalUser(
  config: ServerConfig,
  configured: string,
  target: Extract<UserTarget, { external: unknown }>,
  io: ServerRestoreIO,
): Promise<number> {
  const account = {
    issuer: target.external.issuer ?? configured,
    subject: target.external.subject,
  };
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
    const formats = tableFormats(io.tableFormats);
    const refused = await refuseFormats(db, formats, io);
    if (refused !== undefined) return refused;
    const logins = await openExternalLogin(db, { format: formats.external });
    const at = { ...account, now: nowOf(io) };
    if (target.sub === "disable") {
      const ended = await disableExternalUser(logins, at);
      io.out(TEXTS.server.externalDisabled(account.issuer, account.subject, ended));
    } else {
      await enableExternalUser(logins, at);
      io.out(TEXTS.server.externalEnabled(account.issuer, account.subject));
    }
    return 0;
  } catch (e) {
    if (e instanceof TableFormatError) return sayFormatRefused(e, io);
    if (!(e instanceof ExternalLoginError)) throw e;
    if (e.code === "unknown_user") {
      io.err(TEXTS.server.externalUnknown(account.issuer, account.subject));
      return 4;
    }
    if (e.code === "tenant_deleting") {
      io.err(TEXTS.server.externalTenantDeleting(account.issuer, account.subject));
      return 5;
    }
    if (e.code === "external_not_initialized") {
      io.err(TEXTS.server.startRefused("external", "not_initialized"));
      return 5;
    }
    throw e;
  } finally {
    await db.close();
  }
}
