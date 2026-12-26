// Starting the service in the background (06-cli §3 «Step by step»), apart from the other service commands
// (./commands.ts, whose head says how `start` goes about it): `saveslot mcp` starts the service too,
// and stays up as long as its host does. So nothing here loads the kernel, the service layer, a
// store or the HTTP server; the entry package's mcp-memory.test.ts checks it.

import { spawn } from "node:child_process";
import { closeSync, fchmodSync, openSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { HealthBody } from "@fluxvita/saveslot-server";
import {
  LocalTenantError,
  readTenantDirectory,
  upgradeBackupDir,
} from "@fluxvita/saveslot-service/internal/local-home";
import {
  checkLockAvailable,
  osFileLock,
  PgliteStoreError,
} from "@fluxvita/saveslot-store-pglite/internal/lock";
import { type Config, ConfigInvalid, readConfig } from "./config.ts";
import { lastFailureFile, lockDir, logFile, pidFile, runDir, socketFile } from "./home-files.ts";
import { health, upgradeOf } from "./local-request.ts";
import { nodeOptions } from "./low-memory.ts";
import type { EvalLinked } from "./service.ts";
import { type BackupFailure, TEXTS } from "./texts.ts";
import { daemonVersion } from "./version.ts";

export interface CommandIO {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * How long `start` waits for ready and `stop` for the process to go, in milliseconds. While the
 * service says it upgrades the store's format, `start` waits on, and this wait starts again after.
 */
export const WAIT_MS = 60_000;
export const POLL_MS = 100;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How long `start` waits for a service it saw fail to exit, after asking it to stop. */
const FAILED_EXIT_WAIT_MS = 10_000;

/**
 * What a command says when no lock can be taken on this platform (a musl Linux: 06-cli §6.2, exit
 * 5); undefined for any other error.
 */
export function platformRefusal(e: unknown): string | undefined {
  return e instanceof PgliteStoreError && e.code === "platform_unsupported"
    ? TEXTS.platformUnsupported(e.message)
    : undefined;
}

/**
 * Whether the home's lock is held by a process; takes and releases it when it is free, so it is
 * asked only when `/health` does not answer (see the head of this file).
 */
export async function lockHeld(home: string): Promise<boolean> {
  try {
    const l = await osFileLock.acquire(lockDir(home));
    await l.release();
    return false;
  } catch (e) {
    if (e instanceof PgliteStoreError && e.code === "store_locked") return true;
    // No run/ directory: nothing ever ran here.
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

export async function readPid(home: string): Promise<number | undefined> {
  try {
    const t = (await readFile(pidFile(home), "utf8")).trim();
    return /^[1-9][0-9]{0,9}$/.test(t) ? Number(t) : undefined;
  } catch {
    return undefined;
  }
}

/** The path of this package's process entry, as a source or built file. */
export function binPath(): string {
  const self = fileURLToPath(import.meta.url);
  return fileURLToPath(new URL(`./bin${extname(self)}`, import.meta.url));
}

/** The home's configuration, or undefined after saying on stderr why the file is refused. */
export async function checkedConfig(home: string, io: CommandIO): Promise<Config | undefined> {
  try {
    return await readConfig(home);
  } catch (e) {
    if (!(e instanceof ConfigInvalid)) throw e;
    io.err(TEXTS.configInvalid);
    for (const p of e.problems) io.err(TEXTS.configProblem(p));
    return undefined;
  }
}

/**
 * Waits until `/health` says ready or failed, the process has exited, or the time is up. While it
 * says the store's format is being upgraded (02-architecture §8), the time is not up: it starts
 * again at each answer, and `upgrading` is told each step once; with `untilUpgrading`, the wait
 * ends there instead (`"upgrading"`).
 */
export async function waitReady(
  socket: string,
  exited: () => boolean,
  stop?: AbortSignal,
  o: {
    readonly upgrading?: (u: { from: number; to: number; step?: string }) => void;
    readonly untilUpgrading?: boolean;
    readonly waitMs?: number;
  } = {},
): Promise<HealthBody | "exited" | "timeout" | "stopped" | "upgrading"> {
  const waitMs = o.waitMs ?? WAIT_MS;
  let until = Date.now() + waitMs;
  let told: string | undefined;
  while (Date.now() < until) {
    // Asked to stop (a signal to `setup`): no longer waited for; the process is left to start.
    if (stop?.aborted === true) return "stopped";
    const h = await health(socket, 2000);
    if (h !== undefined && (h.state === "ready" || h.state === "failed")) return h;
    if (h === undefined && exited()) return "exited";
    const u = h?.state === "starting" ? upgradeOf(h) : undefined;
    if (u !== undefined) {
      if (o.untilUpgrading === true) return "upgrading";
      until = Date.now() + waitMs;
      const at = u.step ?? "";
      if (at !== told) {
        told = at;
        o.upgrading?.(u);
      }
    }
    await sleep(POLL_MS);
  }
  return "timeout";
}

/**
 * `start`. What it cannot do for the file system's sake (a home that is a file, a directory that
 * cannot be read, `run/` that is a file) is a failure to start, exit 7, said by a code without a
 * path; it does not throw.
 */
export async function start(
  home: string,
  io: CommandIO,
  o: {
    /** Aborted: no longer waited for (the caller is stopping); 1. */
    readonly stop?: AbortSignal;
    /** Called when this call started the service (not one that was running already). */
    readonly onStarted?: () => void;
    /** `--eval-clock`: the test clock's starting moment, passed on to the service (evaluations). */
    readonly evalClock?: string;
    /** `--eval-linked-provider` and `--eval-linked-key-file`, passed on likewise (evaluations). */
    readonly evalLinked?: EvalLinked;
    /** `--no-upgrade-backup`: this start does not back up the store before upgrading its format. */
    readonly noUpgradeBackup?: boolean;
    /**
     * Not waited for while the service upgrades the store's format: 7 then (the MCP bridge, which
     * answers its calls `unavailable` meanwhile rather than hold them).
     */
    readonly untilUpgrading?: boolean;
  } = {},
): Promise<number> {
  try {
    // Where no lock can be taken, the service would fail as it starts: refused before it is spawned.
    await checkLockAvailable();
    return await startService(home, io, o);
  } catch (e) {
    const refused = platformRefusal(e);
    if (refused !== undefined) {
      io.err(refused);
      return 5;
    }
    io.err(TEXTS.startHomeUnusable(failureCode(e)));
    return 7;
  }
}

/**
 * The arguments `start` gives the service it spawns: the home, its log, and the options of this
 * start that are not in config.toml (`--eval-clock`, `--eval-linked-provider` and
 * `--eval-linked-key-file`, `--no-upgrade-backup`).
 */
export function serviceArgs(
  home: string,
  o: {
    readonly evalClock?: string;
    readonly evalLinked?: EvalLinked;
    readonly noUpgradeBackup?: boolean;
  },
): string[] {
  return [
    "--home",
    home,
    "--log",
    logFile(home),
    ...(o.evalClock !== undefined ? ["--eval-clock", o.evalClock] : []),
    ...evalLinkedArgs(o.evalLinked),
    ...(o.noUpgradeBackup === true ? ["--no-upgrade-backup"] : []),
  ];
}

/** The arguments that give the service an evaluation run's provider of linked tables. */
export function evalLinkedArgs(at: EvalLinked | undefined): string[] {
  return at === undefined
    ? []
    : ["--eval-linked-provider", at.url, "--eval-linked-key-file", at.keyFile];
}

/** A stable code for what went wrong: a home's, a file system's, or `internal`; never a path. */
function failureCode(e: unknown): string {
  if (e instanceof LocalTenantError) return e.code;
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && /^E[A-Z]+$/.test(code) ? code.toLowerCase() : "internal";
}

/** The environment the service is spawned with: this one without `SAVESLOT_TOKEN`. */
function serviceEnv(): NodeJS.ProcessEnv {
  const { SAVESLOT_TOKEN: _, ...env } = process.env;
  return env;
}

async function startService(
  home: string,
  io: CommandIO,
  o: {
    readonly stop?: AbortSignal;
    readonly onStarted?: () => void;
    readonly evalClock?: string;
    readonly evalLinked?: EvalLinked;
    readonly noUpgradeBackup?: boolean;
    readonly untilUpgrading?: boolean;
  },
): Promise<number> {
  // Known once the configuration is read, for a service this call starts.
  let skipBackup = false;
  let toldSkip = false;
  const waiting = {
    upgrading: (u: { from: number; to: number; step?: string }) => {
      if (skipBackup && !toldSkip) {
        toldSkip = true;
        io.err(TEXTS.upgradeBackupSkipped);
      }
      io.err(TEXTS.startUpgrading(u.from, u.to, u.step));
    },
    ...(o.untilUpgrading === true ? { untilUpgrading: true } : {}),
  };
  try {
    await readTenantDirectory(home);
  } catch (e) {
    if (e instanceof LocalTenantError && e.code === "not_initialized") {
      io.err(TEXTS.notInitialized(home));
      return 5;
    }
    throw e;
  }
  const socket = socketFile(home);
  const mine = daemonVersion();
  const running = await health(socket);
  if (running !== undefined && running.state !== "failed") {
    const h =
      running.state === "ready" ? running : await waitReady(socket, () => false, o.stop, waiting);
    if (h === "stopped") return 1;
    if (h === "upgrading") return 7;
    if (typeof h === "object" && h.state === "ready") {
      if (h.version !== mine) {
        io.err(TEXTS.versionMismatch(h.version, mine));
        return 1;
      }
      io.out(TEXTS.alreadyRunning(h.pid));
      return 0;
    }
    if (h === "timeout") {
      // Still starting (it may be recovering): left alone; a second process would only fail.
      io.err(TEXTS.startTimedOut(running.pid));
      return 7;
    }
  }

  // Refused here, before a process is spawned: the reason goes to the user, not to the log.
  const config = await checkedConfig(home, io);
  if (config === undefined) return 5;
  skipBackup = o.noUpgradeBackup === true || !config.upgradeBackup;

  await mkdir(runDir(home), { recursive: true, mode: 0o700 });
  const log = openSync(logFile(home), "a", 0o600);
  let child: ReturnType<typeof spawn>;
  try {
    fchmodSync(log, 0o600);
    const bin = binPath();
    // Run from the sources (development, tests): the workspace packages by their source entries.
    const conditions = bin.endsWith(".ts") ? ["--conditions=source"] : [];
    // A bridge runs with a connection's token; the service takes no token and keeps none.
    // The service writes its own lines to the log and rotates it (./log-file.ts); the descriptor
    // given as stdout and stderr keeps what Node itself writes on a crash. Node's own options
    // first: `service.low_memory` (./low-memory.ts) can only be given there.
    const args = [...nodeOptions(config.lowMemory), ...conditions, bin, ...serviceArgs(home, o)];
    child = spawn(process.execPath, args, {
      detached: true,
      stdio: ["ignore", log, log],
      env: serviceEnv(),
    });
  } finally {
    closeSync(log);
  }
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });
  child.unref();

  let h = await waitReady(socket, () => exited, o.stop, waiting);
  let other: number | undefined;
  if (h === "exited" && (await lockHeld(home))) {
    // Ours lost the home's lock to a process starting meanwhile (another start, a bridge): that
    // one is not listening yet; it is waited for as ours would have been.
    other = await readPid(home);
    h = await waitReady(socket, () => false, o.stop, waiting);
  }
  if (h === "stopped") return 1;
  if (h === "upgrading") return 7;
  if (typeof h === "object" && h.state === "ready") {
    // Another start may have won the home's lock: then it is that process that answers.
    if (h.version !== mine) {
      io.err(TEXTS.versionMismatch(h.version, mine));
      return 1;
    }
    if (h.pid === child.pid) o.onStarted?.();
    io.out(h.pid === child.pid ? TEXTS.started(h.pid, socket) : TEXTS.alreadyRunning(h.pid));
    return 0;
  }
  if (typeof h === "object") {
    // Failed: the process holds the lock while it lives; stopped, and waited for (a bounded
    // while), so that what comes next (`status`, another start) finds the home free.
    if (h.pid === child.pid && !exited) {
      const gone = new Promise<void>((r) => child.once("exit", () => r()));
      child.kill("SIGTERM");
      await Promise.race([gone, sleep(FAILED_EXIT_WAIT_MS)]);
    }
    const f = failedStart(h, await backupFailure(home, h));
    io.err(f.text);
    return f.code;
  }
  if (h === "timeout") {
    // Not killed: it may be recovering (02-architecture §8), which takes as long as it takes.
    io.err(TEXTS.startTimedOut(other ?? (child.pid as number)));
    return 7;
  }
  io.err(TEXTS.startFailed("exited"));
  return 7;
}

/**
 * What `start` says, and its exit code, for a service that answered `failed`. A store of another
 * format, or one whose upgrade failed, is refused until something is done about it (06-cli §6.2:
 * 5); any other failure of a started service may pass on a retry (7). `backup`: why the backup
 * before an upgrade was not made, when it is known (`backupFailure`).
 */
export function failedStart(
  h: HealthBody,
  backup?: BackupFailure,
): { readonly text: string; readonly code: number } {
  switch (h.reason) {
    case "data_dir_permissions":
      return { text: TEXTS.startDataDirOpen, code: 7 };
    case "format_too_old":
      return { text: TEXTS.startFormatTooOld, code: 5 };
    case "format_too_new":
      return { text: TEXTS.startFormatTooNew, code: 5 };
    case "anchor_too_new":
      return { text: TEXTS.startAnchorTooNew, code: 5 };
    case "upgrade_failed":
      return {
        text:
          upgradeOf(h)?.step === "backup"
            ? TEXTS.startUpgradeBackupFailed(backup)
            : TEXTS.startUpgradeFailed(upgradeOf(h)?.step),
        code: 5,
      };
    default:
      return { text: TEXTS.startFailed(h.reason ?? "failed"), code: 7 };
  }
}

/**
 * Why the service that answered `h` did not make the backup before an upgrade, as it kept it under
 * run/ (`lastFailureFile`), and where that backup goes; undefined when it is not that failure, or
 * the record is not of this start.
 */
async function backupFailure(home: string, h: HealthBody): Promise<BackupFailure | undefined> {
  const u = upgradeOf(h);
  if (h.reason !== "upgrade_failed" || u?.step !== "backup") return undefined;
  try {
    const v = JSON.parse(await readFile(lastFailureFile(home), "utf8")) as Record<string, unknown>;
    const { at, backup, code } = v;
    if (typeof at !== "string" || !(Date.parse(at) >= Date.parse(h.since))) return undefined;
    if (typeof backup !== "string") return undefined;
    return {
      why: backup,
      dir: upgradeBackupDir(home, u.from),
      ...(typeof code === "string" && /^E[A-Z0-9]{1,30}$/.test(code) ? { code } : {}),
    };
  } catch {
    return undefined;
  }
}
