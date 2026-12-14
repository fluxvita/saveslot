// What a `saveslot server …` command is given (server-commands.ts, server-restore-command.ts,
// server-user-command.ts): a module of its own, so that they import it without importing each other.

import type { restoreTenantFromBackup, TableFormatOverrides } from "@fluxvita/saveslot-service";
import type { ControlDatabase, PostgresBackendOptions } from "@fluxvita/saveslot-store-postgres";
import type { CommandIO } from "./commands.ts";
import type { DatabaseAt } from "./server-config.ts";
import type { PasswordTerminal } from "./server-password.ts";

export interface ServerCommandIO extends CommandIO {
  /** The process's environment: where the configuration is read from. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Tests only, until the setting is read from the environment: the web viewer turned on, as
   * `ServerConfig.web`.
   */
  readonly web?: { readonly origin: string };
  /** Opens the control database (a test gives one of its own backend's). */
  readonly openControl?: (at: DatabaseAt) => Promise<ControlDatabase>;
  /** `server start`: resolves when the server is to stop (default: SIGTERM or SIGINT). */
  readonly stopped?: () => Promise<void>;
  /**
   * `server start`, once closing: resolves at a stop signal that is to cut the closing short (default:
   * SIGTERM or SIGINT again).
   */
  readonly stoppedAgain?: () => Promise<void>;
  /**
   * `server start`, once closed with a tenant's use given up on (06-cli §4.1): ends the process with
   * this code once what was written is out. Absent (tests), the command returns, and the process
   * ends when what the use holds lets it.
   */
  readonly exit?: (code: number) => Promise<void>;
  /**
   * The terminal a password is asked on (default: the controlling terminal); undefined when there
   * is none.
   */
  readonly terminal?: () => PasswordTerminal | undefined;
  /**
   * Tests only: a group of the control database's tables of another format, with other upgrade
   * steps, in place of its own (02-architecture §8).
   */
  readonly tableFormats?: TableFormatOverrides;
}

/** What `restore` and the commands that make tenants are given besides (a test gives its own). */
export interface ServerRestoreIO extends ServerCommandIO {
  /** Opens the tenants' databases (a test gives its own backend). */
  readonly backend?: Parameters<typeof restoreTenantFromBackup>[0]["backend"];
  /** The clock, in `toISOString` form. */
  readonly now?: () => string;
  /** Tests only: the cell backend's format and upgrade steps (the kernel's otherwise). */
  readonly formatUpgrade?: PostgresBackendOptions["formatUpgrade"];
}

/** A server command's log line on stderr, as `server start` writes its warnings. */
export const logLine =
  (io: Pick<ServerCommandIO, "err">) =>
  (event: string, fields: Readonly<Record<string, string>>): void =>
    io.err(JSON.stringify({ warning: event, ...fields }));
