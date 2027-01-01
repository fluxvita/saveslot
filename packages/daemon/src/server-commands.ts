// `saveslot server …` (docs/zh-CN/spec/06-cli.md §4.1 «Operations commands for self-hosted servers», «Server mode configuration»;
// 02-architecture §9 «Prerequisites for self-hosting»): the commands a deployer runs on the server. Not contract
// operations: they open the control database themselves.
//
// `init` is safe to run again: the handle key file is made when it is not there and only checked
// when it is; the control database's tables are made when it has none and only their format is
// checked when it has them: the control plane's, and the chosen identity provider's
// (server-identity.ts). The control database is the deployer's: made beforehand, owned by the
// service's role; `init` does not create it. With `--user <name>` and the local accounts, it makes
// the first account and its tenant when there is no account yet, the password read as `server
// user add` reads it (./server-user-command.ts); with accounts there, it makes none and asks for no
// password. With the external login configured, `--user` is refused before anything is made.
//
// `start` runs the server in the foreground (run-server.ts) until SIGTERM or SIGINT, or until its
// control database's connection goes away (and the server lock with it): then it closes and exits 7,
// for the process manager to start it again. `restore` is in server-restore-command.ts, `user` in
// server-user-command.ts, `downgrade` in server-downgrade-command.ts.
//
// Exit codes (06 §6.2): 5 for a configuration, key file, identity setting or control database
// table refused, and for init's first account refused (its name or password, the external login);
// 7 when the control database cannot be reached, a server already runs on it, or its connection
// went away while serving; 2 for a usage error or a password file refused; 8 for init --user with
// no terminal and no password file; 130 at Ctrl-C at the password prompt.

import { parseArgs } from "node:util";
import {
  type ControlUpgradeEvent,
  CursorKeys,
  checkTableFormats,
  creatingBusy,
  HandleKeyFileError,
  initControlPlane,
  initOAuthTables,
  initWebTables,
  inOrder,
  LocalAccountsError,
  listLocalUsers,
  NAME_SHAPE,
  PASSWORD_MAX,
  PASSWORD_MIN,
  raiseServerGeneration,
  refuseUnknownFormats,
  TableFormatError,
  tableFormats,
  upgradeTables,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { eventLine } from "./log-lines.ts";
import { daemonVersion } from "./main.ts";
import {
  CellIdentityRefused,
  CellUnreachable,
  ControlUnreachable,
  ControlUpgradeFailed,
  ControlUpgradeNeedsAlone,
  type RunningServer,
  runServer,
  ServerAlreadyRunning,
  ServerConfigNotRecorded,
  ServerConfigRefused,
  ServerStartRefused,
  ServerStartStopped,
  UnknownTableGroup,
  WebFilesMissing,
} from "./run-server.ts";
import {
  type CheckDerivedTarget,
  checkDerivedTarget,
  serverCheckDerived,
} from "./server-check-derived-command.ts";
import {
  type ClearLeftTarget,
  clearLeftTarget,
  serverClearLeft,
} from "./server-clear-left-command.ts";
import type { ServerCommandIO } from "./server-command-io.ts";
import { readServerConfig, type ServerConfig, ServerConfigInvalid } from "./server-config.ts";
import {
  type DowngradeTarget,
  downgradeTarget,
  serverDowngrade,
} from "./server-downgrade-command.ts";
import {
  IdentityTablesRefused,
  initIdentityTables,
  readIdentity,
  ServerIdentityRefused,
} from "./server-identity.ts";
import { KnownAppsRefused } from "./server-known-apps.ts";
import { LinkedKeyRefused } from "./server-linked-provider.ts";
import { releaseServerLock, takeServerLock } from "./server-lock.ts";
import { restoreTarget, type ServerRestoreIO, serverRestore } from "./server-restore-command.ts";
import { sayFormatRefused } from "./server-table-formats.ts";
import { serverTenant, type TenantDeleteTarget, tenantTarget } from "./server-tenant-command.ts";
import {
  accountRefused,
  addUser,
  openAccounts,
  type PasswordSource,
  passwordSource,
  readPassword,
  serverUser,
  type UserTarget,
  userTarget,
} from "./server-user-command.ts";
import { serverWeb, webTarget } from "./server-web-command.ts";
import { TEXTS } from "./texts.ts";

const SUBCOMMANDS = ["init", "start", "restore", "user", "web", "tenant", "downgrade"] as const;

/** `init`'s first account: its name, and the password file if one is given. */
interface FirstUser {
  readonly user?: string;
  readonly passwordFile?: string;
}

/**
 * The stop signals, SIGTERM and SIGINT: what a supervisor (systemd, a container) sends. `stopped`
 * resolves at the first. A second one while the server still starts ends the process at once, as
 * Node's default would (each step of a control database upgrade is its own transaction): `end`,
 * which takes the listeners off and raises the signal again. Once `whileClosing` is given its
 * function, every later one calls it instead (a second signal cuts the closing short, 06-cli §4.1
 * `saveslot server start`), not Node's default, which would end the process with the lock and the
 * tenants left as they were. `cancel` stops listening for them. `from` and `end` are the tests'.
 */
export function stopSignal(
  o: {
    readonly from?: Pick<NodeJS.EventEmitter, "on" | "off">;
    readonly end?: (signal: NodeJS.Signals) => void;
  } = {},
): {
  readonly stopped: Promise<void>;
  whileClosing(fn: () => void): void;
  cancel(): void;
} {
  const from = o.from ?? process;
  const stopped = Promise.withResolvers<void>();
  let first = true;
  const cancel = () => {
    from.off("SIGTERM", on);
    from.off("SIGINT", on);
  };
  let later: (signal: NodeJS.Signals) => void =
    o.end ??
    ((signal) => {
      cancel();
      process.kill(process.pid, signal);
    });
  function on(signal: NodeJS.Signals) {
    if (first) {
      first = false;
      stopped.resolve();
      return;
    }
    later(signal);
  }
  from.on("SIGTERM", on);
  from.on("SIGINT", on);
  return {
    stopped: stopped.promise,
    whileClosing: (fn) => {
      first = false;
      later = () => fn();
    },
    cancel,
  };
}

/** Runs `saveslot server <argv…>`; resolves with the exit code. */
export async function serverCommand(argv: readonly string[], io: ServerRestoreIO): Promise<number> {
  const [sub, ...rest] = argv;
  if (sub === undefined || !(SUBCOMMANDS as readonly string[]).includes(sub)) {
    io.err(TEXTS.usage(TEXTS.server.usage));
    return 2;
  }
  let target: Exclude<ReturnType<typeof restoreTarget>, number> | undefined;
  let user: UserTarget | undefined;
  let tenantDelete: TenantDeleteTarget | undefined;
  let checking: CheckDerivedTarget | undefined;
  let clearing: ClearLeftTarget | undefined;
  let first: FirstUser = {};
  let web: "revoke-all" | undefined;
  let downgrade: DowngradeTarget | undefined;
  if (sub === "web") {
    const t = webTarget(rest, io);
    if (typeof t === "number") return t;
    web = t;
  } else if (sub === "downgrade") {
    const t = downgradeTarget(rest, io);
    if (typeof t === "number") return t;
    downgrade = t;
  } else if (sub === "restore") {
    const t = restoreTarget(rest, io);
    if (typeof t === "number") return t;
    target = t;
  } else if (sub === "user") {
    const t = userTarget(rest, io);
    if (typeof t === "number") return t;
    user = t;
  } else if (sub === "tenant" && rest[0] === "clear-left") {
    const t = clearLeftTarget(rest.slice(1), io);
    if (typeof t === "number") return t;
    clearing = t;
  } else if (sub === "tenant" && (rest[0] === "check-derived" || rest[0] === "check-left")) {
    const t = checkDerivedTarget(rest.slice(1), io, rest[0] === "check-left" ? "left" : "derived");
    if (typeof t === "number") return t;
    checking = t;
  } else if (sub === "tenant") {
    const t = tenantTarget(rest, io);
    if (typeof t === "number") return t;
    tenantDelete = t;
  } else if (sub === "init") {
    const f = initTarget(rest, io);
    if (typeof f === "number") return f;
    first = f;
  } else {
    try {
      parseArgs({ args: [...rest], options: {}, strict: true, allowPositionals: false });
    } catch {
      // The usage, not the argument: one typed by mistake may be a password.
      io.err(TEXTS.usage(TEXTS.server.usage));
      return 2;
    }
  }
  let config: ServerConfig;
  try {
    config = readServerConfig(io.env);
  } catch (e) {
    if (!(e instanceof ServerConfigInvalid)) throw e;
    for (const p of e.problems) io.err(TEXTS.server.configProblem(p));
    return 5;
  }
  try {
    if (target !== undefined) return await serverRestore(config, target, io);
    if (user !== undefined) return await serverUser(config, user, io);
    if (web !== undefined) return await serverWeb(config, io);
    if (downgrade !== undefined) return await serverDowngrade(config, downgrade, io);
    if (checking !== undefined)
      return await serverCheckDerived(
        config,
        checking,
        io,
        io.stopped === undefined ? stopSignal() : { stopped: io.stopped(), cancel: () => {} },
      );
    if (clearing !== undefined) return await serverClearLeft(config, clearing, io);
    if (tenantDelete !== undefined) return await serverTenant(config, tenantDelete, io);
    return sub === "start" ? await serverStart(config, io) : await serverInit(config, first, io);
  } catch (e) {
    // A tenant's storage format upgrade that failed (02-architecture §8): the step and the
    // SQLSTATE only, never the database's message, which may quote what the store holds.
    const { code, step, sqlState } = (e ?? {}) as {
      code?: unknown;
      step?: unknown;
      sqlState?: unknown;
    };
    // A tenant's creation that waited past its turn in this process (02-architecture §7 «Connection»):
    // nothing more was done; a retry in a moment finishes it.
    if (creatingBusy(e)) {
      io.err(TEXTS.server.creatingBusy);
      return 7;
    }
    if (code === "upgrade_failed") {
      io.err(
        TEXTS.server.upgradeFailed(
          typeof step === "string" ? step : undefined,
          typeof sqlState === "string" ? sqlState : undefined,
        ),
      );
      return 5;
    }
    throw e;
  }
}

/** `init`'s options; a number is the exit code of a usage error. */
function initTarget(rest: readonly string[], io: Pick<ServerCommandIO, "err">): FirstUser | number {
  let values: { user?: string[] | undefined; "password-file"?: string[] | undefined };
  try {
    ({ values } = parseArgs({
      args: [...rest],
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: {
        user: { type: "string", multiple: true },
        "password-file": { type: "string", multiple: true },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    // The usage, not the argument: one typed by mistake may be a password.
    io.err(TEXTS.usage(TEXTS.server.usage));
    return 2;
  }
  const users = values.user ?? [];
  const files = values["password-file"] ?? [];
  if (users.length > 1 || users[0] === "") {
    io.err(TEXTS.usage(TEXTS.server.initUserOnce));
    return 2;
  }
  if (files.length > 1 || files[0] === "") {
    io.err(TEXTS.usage(TEXTS.server.passwordFileOnce));
    return 2;
  }
  if (files.length > 0 && users.length === 0) {
    io.err(TEXTS.usage(TEXTS.server.initPasswordFileWithoutUser));
    return 2;
  }
  return {
    ...(users[0] !== undefined ? { user: users[0] } : {}),
    ...(files[0] !== undefined ? { passwordFile: files[0] } : {}),
  };
}

async function serverInit(
  config: ServerConfig,
  first: FirstUser,
  io: ServerRestoreIO,
): Promise<number> {
  // The first account's name and password source before anything is made: refused, nothing is.
  let source: PasswordSource | undefined;
  let password: string | undefined;
  if (first.user !== undefined) {
    if (config.identity !== undefined) {
      io.err(TEXTS.server.userExternal);
      return 5;
    }
    if (!NAME_SHAPE.test(first.user)) {
      return accountRefused(new LocalAccountsError("bad_name", "not a name"), first.user, io);
    }
    source = passwordSource(first.passwordFile, io);
    if (source === undefined) return 8;
    // A file is read now, and its password's length checked, before anything is made; the
    // terminal asks only when the account is to be made, after the tables: a refusal then leaves
    // them in place, and says so.
    if ("file" in source) {
      const read = await readPassword(source, io);
      if (typeof read === "number") return read;
      if (read.length < PASSWORD_MIN || read.length > PASSWORD_MAX) {
        return accountRefused(
          new LocalAccountsError("bad_password", "not a password"),
          first.user,
          io,
        );
      }
      password = read;
    }
  }
  try {
    return await initWith(config, first, source, password, io);
  } finally {
    if (source !== undefined && "terminal" in source) source.terminal.close();
  }
}

async function initWith(
  config: ServerConfig,
  first: FirstUser,
  source: PasswordSource | undefined,
  given: string | undefined,
  io: ServerRestoreIO,
): Promise<number> {
  // The external login's settings before anything is made: a key file it cannot use refuses init
  // as it would refuse start.
  let external: Awaited<ReturnType<typeof readIdentity>>;
  try {
    external = await readIdentity(config);
  } catch (e) {
    if (!(e instanceof ServerIdentityRefused)) throw e;
    io.err(TEXTS.server.identityRefused(e.message));
    return 5;
  }
  let made: boolean;
  try {
    made = (await CursorKeys.createFile(config.handleKeyFile)).created;
  } catch (e) {
    if (e instanceof HandleKeyFileError) {
      io.err(TEXTS.server.keyFileProblem(e.code));
      return 5;
    }
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      io.err(TEXTS.server.keyFileNoDirectory);
      return 5;
    }
    throw e;
  }
  let db: ControlDatabase;
  try {
    db = await (io.openControl ?? ((at) => openControlDatabase(at.cell, at.database)))(
      config.control,
    );
  } catch {
    // The driver's message may name the host or the role: the variable is named instead.
    io.err(TEXTS.server.controlUnreachable);
    return 7;
  }
  try {
    // A group of the control database's tables of an older format is upgraded only with no server
    // running: the server lock taken alone, for the upgrade only; without it, nothing is changed
    // (02-architecture §8; 06-cli §4.1 `server init`). Every group made is upgraded, then the
    // groups not made yet are made, of this version's format.
    const alone = await takeServerLock(db);
    const formats = tableFormats(io.tableFormats);
    // A group or a format this version does not know: refused before anything is written, the
    // server generation included (02-architecture §8 "nothing changed").
    try {
      await refuseUnknownFormats(db, inOrder(formats));
    } catch (e) {
      if (alone) await releaseServerLock(db);
      if (e instanceof TableFormatError) return sayFormatRefused(e, io);
      throw e;
    }
    // Had alone: the server generation raised first (02-architecture §7 «Break of the control database»), before any
    // group is upgraded or made, so that a server whose connection broke meanwhile gives up even
    // if this init fails after changing something.
    if (alone) await raiseServerGeneration(db);
    // Each group upgraded, with its steps' counts (what each voided, deleted), said on the
    // terminal as the steps' log lines have them: `server init` is the way a large database is
    // upgraded (13-self-hosting).
    const upgraded: {
      readonly done: Extract<ControlUpgradeEvent, { event: "control_upgraded" }>;
      readonly steps: Extract<ControlUpgradeEvent, { event: "control_upgrade_step" }>[];
    }[] = [];
    let steps: Extract<ControlUpgradeEvent, { event: "control_upgrade_step" }>[] = [];
    try {
      if (alone) {
        await upgradeTables(db, inOrder(formats), {
          onEvent: (e) => {
            if (e.event === "control_upgrading") steps = [];
            else if (e.event === "control_upgrade_step") steps.push(e);
            else upgraded.push({ done: e, steps });
          },
        });
      } else await checkTableFormats(db, inOrder(formats));
      await initControlPlane(db, { format: formats.control });
      await initOAuthTables(db, { format: formats.oauth });
      await initIdentityTables(db, external, formats);
      // The web viewer's tables, in a deployment that turns it on (13-web-viewer/02-sessions §4).
      if (config.web !== undefined) await initWebTables(db, { format: formats.web });
    } catch (e) {
      if (e instanceof TableFormatError) {
        if (e.code.endsWith("_format_old")) {
          io.err(TEXTS.server.controlUpgradeNeedsAlone(e.tables));
          return 5;
        }
        return sayFormatRefused(e, io);
      }
      if (!(e instanceof IdentityTablesRefused)) throw e;
      io.err(TEXTS.server.startRefused(e.set, e.reason));
      return 5;
    } finally {
      if (alone) await releaseServerLock(db);
    }
    for (const { done, steps } of upgraded) {
      io.out(TEXTS.server.controlUpgraded(done.tables, done.from, done.to));
      for (const s of steps) io.out(TEXTS.server.controlUpgradeStep(s.step, s.counts));
    }
    io.out(made ? TEXTS.server.keyFileMade : TEXTS.server.keyFileKept);
    io.out(TEXTS.server.controlReady);
    if (external !== undefined) return 0;
    return await firstAccount(config, db, first, source, given, io);
  } finally {
    await db.close();
  }
}

/**
 * The local accounts' first account, made when `--user` is given and there is none yet; an account
 * of that name an earlier run left without its tenant is finished. With other accounts there,
 * nothing is made, and no password asked.
 */
async function firstAccount(
  config: ServerConfig,
  db: ControlDatabase,
  first: FirstUser,
  source: PasswordSource | undefined,
  given: string | undefined,
  io: ServerRestoreIO,
): Promise<number> {
  const opened = await openAccounts(db, io);
  if (typeof opened === "number") return opened;
  const users = await listLocalUsers(opened.accounts);
  const same = users.find((u) => u.name === first.user);
  const unfinished =
    same !== undefined && (await opened.control.tenantOf(same.user))?.state !== "active";
  if (users.length > 0 && !unfinished) {
    if (first.user !== undefined) io.out(TEXTS.server.initAccountsExist);
    return 0;
  }
  if (first.user === undefined || source === undefined) {
    io.out(TEXTS.server.initNoUser);
    return 0;
  }
  let password = given;
  if (password === undefined) {
    const read = await readPassword(source, io, TEXTS.server.initAccountNotMade);
    if (typeof read === "number") return read;
    password = read;
  }
  try {
    const { tenant } = await addUser(config, opened, first.user, password, io);
    io.out(
      unfinished
        ? TEXTS.server.initAccountFinished(first.user, tenant)
        : TEXTS.server.initFirstUser(first.user, tenant),
    );
    return 0;
  } catch (e) {
    if (e instanceof LocalAccountsError) {
      return accountRefused(e, first.user, io, TEXTS.server.initAccountNotMade);
    }
    throw e;
  }
}

/**
 * `server start` (06 §4.1): in the foreground until SIGTERM or SIGINT, then closes (in its three
 * steps; another signal cuts them short) and exits 0; or
 * until the control database's connection goes away, then closes and exits 7. Each request is a
 * line on stdout, event lines on stderr (02-architecture §9 «The service log»).
 */
async function serverStart(config: ServerConfig, io: ServerRestoreIO): Promise<number> {
  // Listened for from the start: a stop signal while it waits for the server lock ends the wait at
  // once (06 §4.1); one while it starts closes it once it is up.
  const given = io.stopped;
  const signal =
    given !== undefined
      ? {
          stopped: given(),
          whileClosing: (fn: () => void) => {
            void io.stoppedAgain?.().then(fn);
          },
          cancel: () => {},
        }
      : stopSignal();
  const waiting = new AbortController();
  void signal.stopped.then(() => waiting.abort());
  let running: RunningServer;
  try {
    running = await runServer({
      config,
      version: daemonVersion(),
      signal: waiting.signal,
      ...(io.openControl !== undefined ? { openControl: io.openControl } : {}),
      ...(io.backend !== undefined ? { backend: io.backend } : {}),
      log: (fields) => io.out(JSON.stringify(fields)),
      warn: (event, fields) => io.err(eventLine(event, fields, new Date().toISOString())),
    });
  } catch (e) {
    signal.cancel();
    if (e instanceof ServerStartStopped) return 0;
    if (e instanceof ControlUnreachable) {
      io.err(TEXTS.server.controlUnreachable);
      return 7;
    }
    if (e instanceof ServerAlreadyRunning) {
      io.err(TEXTS.server.alreadyRunning);
      return 7;
    }
    if (e instanceof ControlUpgradeNeedsAlone) {
      io.err(TEXTS.server.controlUpgradeNeedsAlone(e.tables));
      return 5;
    }
    if (e instanceof CellUnreachable) {
      io.err(TEXTS.server.cellUnreachable);
      return 7;
    }
    if (e instanceof CellIdentityRefused) {
      io.err(TEXTS.server.cellIdentityRefused(e.sqlState));
      return 5;
    }
    if (e instanceof ControlUpgradeFailed) {
      io.err(TEXTS.server.controlUpgradeFailed(e.tables, e.step, e.sqlState));
      return 5;
    }
    if (e instanceof ServerConfigRefused) {
      io.err(TEXTS.server.configDiffers(e.differences));
      return 5;
    }
    if (e instanceof ServerConfigNotRecorded) {
      io.err(TEXTS.server.configNotRecorded);
      return 5;
    }
    if (e instanceof ServerStartRefused || e instanceof IdentityTablesRefused) {
      io.err(TEXTS.server.startRefused(e.set, e.reason));
      return 5;
    }
    if (e instanceof WebFilesMissing) {
      io.err(TEXTS.server.webFilesMissing(e.dir));
      return 5;
    }
    if (e instanceof UnknownTableGroup) {
      io.err(TEXTS.server.unknownTableGroup(e.group, e.since));
      return 5;
    }
    if (e instanceof ServerIdentityRefused) {
      io.err(TEXTS.server.identityRefused(e.message));
      return 5;
    }
    if (e instanceof KnownAppsRefused) {
      io.err(TEXTS.server.knownAppsRefused(e.message));
      return 5;
    }
    if (e instanceof LinkedKeyRefused) {
      io.err(TEXTS.server.linkedKeyRefused(e.message));
      return 5;
    }
    if (e instanceof HandleKeyFileError) {
      io.err(TEXTS.server.keyFileProblem(e.code));
      return 5;
    }
    throw e;
  }
  io.out(TEXTS.server.listening(running.address.host, running.address.port));
  const lost = await Promise.race([
    signal.stopped.then(() => false),
    running.failed.then(() => true),
  ]);
  signal.whileClosing(() => running.hurry());
  let tenantsLeft: boolean;
  try {
    ({ tenantsLeft } = await running.close());
  } finally {
    signal.cancel();
  }
  if (lost) io.err(TEXTS.server.controlLost);
  else io.out(TEXTS.server.stoppedCleanly);
  const code = lost ? 7 : 0;
  // A use stuck on a tenant still holds its database connection, which would keep the process up
  // until the supervisor kills it: it ends here instead, its transaction rolled back with the
  // connection (its client was cut at step 2).
  if (tenantsLeft) await io.exit?.(code);
  return code;
}
