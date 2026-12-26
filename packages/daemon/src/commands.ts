// The service commands `init`, `start`, `stop`, `status`, `config` and `service` (docs/zh-CN/spec/06-cli.md §3 «Step by step»
// and its steps 2–3, §4.1, §6.2). They manage the local service process; none is a contract
// operation. The entry package dispatches to `serviceCommand`.
//
// - `init [--data-dir <dir>] [--rotate-session]`: the only command that opens the storage itself, under the home's
//   lock; refused (exit 5, nothing changed) on a home initialized already or while the service
//   runs.
// - `start [--foreground]`: in the background, a detached process of this package's entry, its
//   log appended to `run/saveslot.log` (0600); waits for `GET /health` to say ready. A service
//   running already: same version, nothing to do; another version, exit 1 (it is not restarted:
//   a host may be connected). Failing to start: the process is stopped, exit 7.
//   config.toml is read and checked first (./config.ts): refused, exit 5 and no process spawned.
// - `stop`: signals only a process it has verified. `/health` answering: SIGTERM to the pid of the
//   pid file only when `/health` names that same pid, then waits for that process to exit; another
//   pid: no signal, exit 7. `/health` not answering: the home's lock not held means nothing runs (a
//   pid file left is removed, exit 0); held (starting, or stuck): no signal, exit 7.
// - `status`: what `/health` says, the paths, and the number of pending items (`pending`, as the
//   user session).
// - `config get [<key>]`: each key's value in effect and its source (default or config.toml);
//   a key no part of this version uses is listed as such.
// - `config set <key> <value>`: the two keys this version uses (./config.ts `setConfig`); another
//   known key is refused as not supported (exit 2), and so is a value not of the key's type and
//   limits. A file that is refused already is not written over (exit 5). Says when the value takes
//   effect: the flush interval when the service next starts, the MCP bridge's start at its next run.
// - `service install` / `uninstall`: starting the service at login (./autostart.ts); `install`
//   needs an initialized home (exit 5), as `start` does.
// - `doctor`: each check passed, failed or a reminder (./doctor.ts); 9 when one failed.
//
// The lock is probed only when `/health` does not answer, and once after the stopped process has
// exited: a probe takes the lock for a moment, and a service starting in that moment (one an MCP
// bridge starts, 06-cli §3 step 3) fails with `store_locked`. What is left of that window: a
// service starting just when `stop` or `status` finds no answer on the socket, or just after the
// process `stop` waited for has exited. Such a start fails and is not retried.
//
// `start` itself probes the lock once, after the process it spawned has exited without `/health`
// answering: held, another process is starting (a second start, or a bridge, at the same moment),
// and that one is waited for; the probe fails at once then, and takes nothing from it.

import { spawn } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  AlreadyInitialized,
  ControlFileError,
  DataDirNotEmpty,
  initLocalHome,
  LocalTenantError,
  readTenantDirectory,
  rotateSession,
  ServiceRunning,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { installAutostart, type System, stableNode, uninstallAutostart } from "./autostart.ts";
import { type ConfigKey, KEYS, setConfig, setValue } from "./config.ts";
import { type DoctorOptions, doctor } from "./doctor.ts";
import { lastFailureFile, logFile, pidFile, socketFile } from "./home-files.ts";
import { initBackend } from "./init-backend.ts";
import { health, UPGRADE_STEP, upgradeOf } from "./local-request.ts";
import { nodeOptions } from "./low-memory.ts";
import { daemonVersion, main } from "./main.ts";
import { mcpCommandLine } from "./mcp-command.ts";
import {
  CLOCK_BEHIND_MS,
  clockBehind,
  looksSynced,
  overdueDeletionsOf,
  withSession,
} from "./probes.ts";
import { providerUrlOf } from "./server-config.ts";
import { type EvalLinked, evalClockStart } from "./service.ts";
import { homeProblem } from "./setup-support.ts";
import {
  binPath,
  type CommandIO,
  checkedConfig,
  evalLinkedArgs,
  lockHeld,
  POLL_MS,
  readPid,
  sleep,
  start,
  WAIT_MS,
} from "./start.ts";
import { TEXTS } from "./texts.ts";

export { mcpCommand } from "./mcp-command.ts";
export {
  type CommandIO,
  failedStart,
  platformRefusal,
  serviceArgs,
  start,
  waitReady,
} from "./start.ts";
export { CLOCK_BEHIND_MS, clockBehind, logFile, looksSynced };

/** Whether process `pid` still exists (signal 0; EPERM: it exists, as another user's). */
function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * `init`. `dataDir`, when given, is absolute and normalized already (the command line resolves it
 * against the current directory).
 */
export async function init(
  home: string,
  o: { readonly rotate: boolean; readonly dataDir?: string },
  io: CommandIO,
): Promise<number> {
  const rotate = o.rotate;
  if (!rotate) {
    // The home as it is, before anything is made in it: what is wrong, and how to put it right.
    const problem = await homeProblem(home);
    if (problem !== undefined) {
      io.err(problem);
      return 1;
    }
  }
  try {
    if (rotate) {
      await rotateSession(home, osFileLock);
      io.out(TEXTS.rotated);
      return 0;
    }
    const r = await initLocalHome({
      home,
      ...(o.dataDir !== undefined ? { dataDir: o.dataDir } : {}),
      backend: initBackend(),
      lock: osFileLock,
      now: new Date().toISOString(),
    });
    io.out(TEXTS.initDone(home));
    if (looksSynced(r.dataDir)) io.err(TEXTS.syncedFolder(r.dataDir));
    return 0;
  } catch (e) {
    if (e instanceof AlreadyInitialized) {
      io.err(TEXTS.alreadyInitialized(home));
      return 5;
    }
    if (e instanceof ServiceRunning) {
      io.err(TEXTS.serviceRunningForInit);
      return 5;
    }
    if (e instanceof DataDirNotEmpty) {
      io.err(TEXTS.dataDirNotEmpty(e.path));
      return 5;
    }
    if (rotate && (e as NodeJS.ErrnoException).code === "ENOENT") {
      io.err(TEXTS.notInitialized(home));
      return 5;
    }
    // A home it cannot make or use as it is: the path and why, and how to put it right; 1.
    if (e instanceof ControlFileError) {
      io.err(TEXTS.initMode(e.path, e.message.replace(`${e.path} `, "")));
      return 1;
    }
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "ENOTDIR" || code === "EACCES" || code === "EPERM") {
      io.err(TEXTS.initInTheWay((e as NodeJS.ErrnoException).path ?? home, code));
      return 1;
    }
    throw e;
  }
}

export async function stop(home: string, io: CommandIO): Promise<number> {
  const h = await health(socketFile(home));
  if (h === undefined) {
    if (!(await lockHeld(home))) {
      await rm(pidFile(home), { force: true });
      io.out(TEXTS.notRunning);
      return 0;
    }
    io.err(TEXTS.stopUnverified);
    return 7;
  }
  const pid = await readPid(home);
  if (pid === undefined || h.pid !== pid) {
    io.err(TEXTS.stopPidMismatch);
    return 7;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
  }
  // Waits for that process to exit, without touching the lock meanwhile.
  const until = Date.now() + WAIT_MS;
  while (exists(pid)) {
    if (Date.now() >= until) {
      io.err(TEXTS.stopTimedOut(pid));
      return 7;
    }
    await sleep(POLL_MS);
  }
  io.out(TEXTS.stopped(pid));
  // Its lock went with it; held now, it is another service's, started meanwhile.
  if (await lockHeld(home)) io.err(TEXTS.startedAgain);
  else io.err(TEXTS.stopHint);
  return 0;
}

/** The number of open pending items, as the user session sees them; undefined when not to be had. */
/**
 * A request with the home's user session, its answer as JSON; undefined when there is no session
 * to read, the service does not answer, or the answer is no 200 of JSON. Never throws.
 */
async function pendingCount(home: string): Promise<number | undefined> {
  const v = await withSession(home, "/v1/pending?limit=1");
  const total =
    typeof v === "object" && v !== null ? (v as Record<string, unknown>)["total"] : undefined;
  return typeof total === "number" ? total : undefined;
}

/** The recorded time of the log's newest event (`log.end`); undefined when not to be had. */
async function logEndAt(home: string): Promise<string | undefined> {
  const v = await withSession(home, "/v1/log/end");
  const at =
    typeof v === "object" && v !== null ? (v as Record<string, unknown>)["recorded_at"] : undefined;
  return typeof at === "string" ? at : undefined;
}

/** The last start's failure as kept under run/, when it is of its form; undefined otherwise. */
async function lastFailure(
  home: string,
): Promise<{ reason: string; at: string; step?: string } | undefined> {
  try {
    const v = JSON.parse(await readFile(lastFailureFile(home), "utf8")) as Record<string, unknown>;
    const { reason, at, step } = v;
    if (typeof reason !== "string" || !/^[a-z0-9_]{1,64}$/.test(reason)) return undefined;
    if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return undefined;
    // The step an upgrade failed at, when it is of its form; anything else is left out.
    const ok = typeof step === "string" && UPGRADE_STEP.test(step);
    return { reason, at: new Date(Date.parse(at)).toISOString(), ...(ok ? { step } : {}) };
  } catch {
    return undefined;
  }
}

export async function status(
  home: string,
  io: CommandIO,
  o: { readonly now?: () => number; readonly hints?: () => Promise<readonly string[]> } = {},
): Promise<number> {
  const code = await statusOf(home, io, o);
  // What the CLI package adds (an installed skill older than this saveslot): said either way.
  for (const l of (await o.hints?.().catch(() => [])) ?? []) io.out(l);
  return code;
}

async function statusOf(
  home: string,
  io: CommandIO,
  o: { readonly now?: () => number },
): Promise<number> {
  const socket = socketFile(home);
  const h = await health(socket);
  if (h === undefined) {
    if (await lockHeld(home)) {
      io.out(TEXTS.statusNotAnswering);
      return 7;
    }
    io.out(TEXTS.statusNotRunning);
    // Why the last start failed, when it did (02-architecture §8): a code and a time, as kept.
    const last = await lastFailure(home);
    if (last !== undefined) io.out(TEXTS.statusLastFailure(last.reason, last.at, last.step));
    return 7;
  }
  const pending = h.state === "ready" ? await pendingCount(home) : undefined;
  // The deletions overdue, read with the user session (not in /health, which anyone may read).
  const overdue = h.state === "ready" ? await overdueDeletionsOf(home) : undefined;
  // The data directory the home records (the one the service opened); unknown when unreadable.
  const data = await readTenantDirectory(home).then(
    (d) => d.dataDir,
    () => undefined,
  );
  // The clock behind the log's end by more than 5 minutes (02-architecture §8): said, not refused.
  // The end comes with the user session (`log.end`), not from /health; none to be had, no line.
  const logEnd = h.state === "ready" ? await logEndAt(home) : undefined;
  // Under the test clock, behind is measured from its moment, not this computer's.
  const clockNow =
    h.eval_clock !== undefined ? Date.parse(h.eval_clock.now) : (o.now ?? Date.now)();
  const behindMs = clockBehind(logEnd, clockNow);
  io.out(
    TEXTS.status({
      lock: h.writer_lock === "held",
      ...(typeof h.low_memory === "boolean" ? { lowMemory: h.low_memory } : {}),
      behindMs,
      // The time as parsed, written again: not the string as the service sent it.
      logEnd:
        behindMs !== undefined ? new Date(Date.parse(logEnd as string)).toISOString() : undefined,
      state: h.state,
      reason: h.reason,
      upgrade: upgradeOf(h),
      version: h.version,
      mine: daemonVersion(),
      pid: h.pid,
      since: h.since,
      ...(h.eval_clock !== undefined ? { evalClock: h.eval_clock.now } : {}),
      home,
      data,
      socket,
      pending,
      ...(h.residue !== undefined ? { residue: h.residue } : {}),
      ...(overdue !== undefined && overdue.length > 0
        ? { overdue: { deletions: overdue, now: h.eval_clock?.now ?? new Date().toISOString() } }
        : {}),
    }),
  );
  return h.state === "ready" ? 0 : 7;
}

/** `config get [<key>]` and `config set <key> <value>` (06 §4.2). */
export async function configCommand(
  home: string,
  args: readonly string[],
  io: CommandIO,
): Promise<number> {
  const [verb, key, ...rest] = args;
  if (verb === "set") return configSet(home, args.slice(1), io);
  if (verb !== "get" || rest.length > 0) {
    io.err(TEXTS.usage(TEXTS.configUsage));
    return 2;
  }
  if (key !== undefined && !KEYS.has(key as ConfigKey)) {
    io.err(TEXTS.configUnknownKey(key));
    return 2;
  }
  const config = await checkedConfig(home, io);
  if (config === undefined) return 5;
  for (const e of config.entries) {
    if (key === undefined || e.key === key) io.out(TEXTS.configEntry(e));
  }
  return 0;
}

/** `config set <key> <value>`: one of the keys this version uses. */
async function configSet(home: string, args: readonly string[], io: CommandIO): Promise<number> {
  const [key, written, ...rest] = args;
  if (key === undefined || written === undefined || rest.length > 0) {
    io.err(TEXTS.usage(TEXTS.configUsage));
    return 2;
  }
  if (!KEYS.has(key as ConfigKey)) {
    io.err(TEXTS.configUnknownKey(key));
    return 2;
  }
  const v = setValue(key as ConfigKey, written);
  if (!v.ok) {
    io.err(TEXTS.configSetRefused);
    // A key this version does not use: nothing to set, rather than the file check's "remove it".
    io.err(
      v.problem.kind === "unsupported_key"
        ? TEXTS.configSetUnsupported(v.problem.key)
        : TEXTS.configProblem(v.problem),
    );
    return 2;
  }
  const config = await checkedConfig(home, io);
  if (config === undefined) return 5;
  const { commentsDropped } = await setConfig(home, config, key as ConfigKey, v.value);
  io.out(TEXTS.configSet(key, String(v.value)));
  if (commentsDropped) io.out(TEXTS.configCommentsDropped);
  if (key === "mcp.autostart") io.out(TEXTS.configTakesEffectBridge);
  else if ((await health(socketFile(home))) !== undefined) io.out(TEXTS.configTakesEffectRestart);
  else io.out(TEXTS.configTakesEffectStart);
  // The start-at-login job has the setting in its own command line.
  if (key === "service.low_memory") io.out(TEXTS.configTakesEffectAutostart);
  return 0;
}

/** The service command `name` with its arguments; resolves with the exit code. */
export async function serviceCommand(
  name: "init" | "start" | "stop" | "status" | "config" | "mcp" | "service" | "doctor",
  argv: readonly string[],
  io: CommandIO,
  /** Tests: the system `service` runs its commands on (never launchctl or systemctl in a test). */
  sys: System = realSystem(),
  /** `doctor`: what the entry package adds (the hosts' entries, from the CLI package). */
  more: DoctorOptions = {},
): Promise<number> {
  if (name === "mcp") return mcpCommandLine(argv, io);
  let values: Record<string, string | boolean | undefined>;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: {
        home: { type: "string" },
        help: { type: "boolean", short: "h" },
        ...(name === "init"
          ? { "rotate-session": { type: "boolean" }, "data-dir": { type: "string" } }
          : {}),
        ...(name === "start"
          ? {
              foreground: { type: "boolean" },
              "eval-clock": { type: "string" },
              "eval-linked-provider": { type: "string" },
              "eval-linked-key-file": { type: "string" },
              "no-upgrade-backup": { type: "boolean" },
            }
          : {}),
      },
      strict: true,
      allowPositionals: name === "config" || name === "service",
    }));
  } catch (e) {
    io.err(TEXTS.usage((e as Error).message));
    return 2;
  }
  if (values["help"] === true) {
    io.out(TEXTS.commandHelp[name]);
    return 0;
  }
  const home = resolve(
    typeof values["home"] === "string" ? values["home"] : join(homedir(), ".saveslot"),
  );
  switch (name) {
    case "init": {
      const dataDir = values["data-dir"];
      if (typeof dataDir === "string" && values["rotate-session"] === true) {
        io.err(TEXTS.usage("--data-dir is only for a new home, not with --rotate-session"));
        return 2;
      }
      if (dataDir === "") {
        io.err(TEXTS.usage("--data-dir needs a directory"));
        return 2;
      }
      return init(
        home,
        {
          rotate: values["rotate-session"] === true,
          // Relative to the current directory, normalized: what the home records is this path.
          ...(typeof dataDir === "string" ? { dataDir: resolve(dataDir) } : {}),
        },
        io,
      );
    }
    case "start": {
      const evalClock = values["eval-clock"];
      if (typeof evalClock === "string" && evalClockStart(evalClock) === undefined) {
        io.err(TEXTS.usage("--eval-clock needs an RFC 3339 moment with its offset"));
        return 2;
      }
      // An evaluation run's provider of linked tables (02-architecture §11): both options, with
      // the test clock, the address as the server takes one; the key file is read as the
      // service starts.
      const provider = values["eval-linked-provider"];
      const keyFile = values["eval-linked-key-file"];
      let evalLinked: EvalLinked | undefined;
      if (typeof provider === "string" || typeof keyFile === "string") {
        if (typeof provider !== "string" || typeof keyFile !== "string" || keyFile === "") {
          io.err(TEXTS.usage("--eval-linked-provider and --eval-linked-key-file go together"));
          return 2;
        }
        if (typeof evalClock !== "string") {
          io.err(TEXTS.usage("--eval-linked-provider is for an evaluation run: give --eval-clock"));
          return 2;
        }
        const url = providerUrlOf(provider);
        if (!("url" in url)) {
          io.err(TEXTS.usage(`--eval-linked-provider: ${url.problem}`));
          return 2;
        }
        evalLinked = { url: url.url, keyFile: resolve(keyFile) };
      }
      const clock = typeof evalClock === "string" ? ["--eval-clock", evalClock] : [];
      const noBackup = values["no-upgrade-backup"] === true;
      return values["foreground"] === true
        ? main([
            "--home",
            home,
            ...clock,
            ...evalLinkedArgs(evalLinked),
            ...(noBackup ? ["--no-upgrade-backup"] : []),
          ])
        : start(home, io, {
            ...(typeof evalClock === "string" ? { evalClock } : {}),
            ...(evalLinked !== undefined ? { evalLinked } : {}),
            ...(noBackup ? { noUpgradeBackup: true } : {}),
          });
    }
    case "stop":
      return stop(home, io);
    case "status":
      return status(home, io, more.hints !== undefined ? { hints: more.hints } : {});
    case "config":
      return configCommand(home, positionals, io);
    case "service":
      return autostartCommand(home, positionals, io, sys);
    case "doctor":
      return doctor(home, io, sys, more);
  }
}

/** This process's system: the platform, the user, and commands run without a shell. */
function realSystem(): System {
  return {
    platform: process.platform,
    userHome: homedir(),
    uid: process.getuid?.() ?? -1,
    env: process.env,
    run: (command, args) =>
      new Promise((r) => {
        const child = spawn(command, [...args], { stdio: "ignore" });
        child.once("error", () => r({ code: undefined }));
        child.once("exit", (code) => r({ code: code ?? undefined }));
      }),
  };
}

/**
 * The service's command line as `start` spawns it, in the foreground and supervised. The
 * low-memory setting is written as it is now: changing it later takes `service install` again.
 */
function supervisedArgv(home: string, lowMemory: boolean): string[] {
  const bin = binPath();
  const conditions = bin.endsWith(".ts") ? ["--conditions=source"] : [];
  return [
    // A path that stays when Node is upgraded, when this Node has one (./autostart.ts).
    stableNode(process.execPath),
    ...nodeOptions(lowMemory),
    ...conditions,
    bin,
    "--home",
    home,
    "--log",
    logFile(home),
    "--supervised",
  ];
}

/** `service install` / `uninstall` (06 §4.1). */
export async function autostartCommand(
  home: string,
  args: readonly string[],
  io: CommandIO,
  sys: System,
): Promise<number> {
  const [verb, ...rest] = args;
  if ((verb !== "install" && verb !== "uninstall") || rest.length > 0) {
    io.err(TEXTS.usage(TEXTS.autostartUsage));
    return 2;
  }
  if (verb === "uninstall") return uninstallAutostart(io, sys);
  try {
    await readTenantDirectory(home);
  } catch (e) {
    if (e instanceof LocalTenantError && e.code === "not_initialized") {
      io.err(TEXTS.notInitialized(home));
      return 5;
    }
    throw e;
  }
  const config = await checkedConfig(home, io);
  if (config === undefined) return 5;
  return installAutostart(
    { argv: supervisedArgv(home, config.lowMemory), log: logFile(home) },
    io,
    sys,
  );
}
