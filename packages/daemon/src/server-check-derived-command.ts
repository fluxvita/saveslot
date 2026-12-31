// `saveslot server tenant check-derived` (docs/zh-CN/spec/06-cli.md §4.1): in how many tenants a
// stored derived table is not what its rule gives. Three numbers, and by ID the tenants that could
// not be checked; nothing of what a tenant holds, and nothing written: a tenant whose storage is of
// an older format is not upgraded, it counts as not checked.
//
// One tenant at a time, by ID, on one connection, with `--pause <ms>` between two and `--timeout
// <seconds>` for each. A stop signal ends it after the tenant it is at, and it says from where
// `--after <tenant>` goes on; so does a line on stderr as it goes, for one killed.

import { parseArgs } from "node:util";
import {
  activeTenantsAfter,
  type DerivedStanding,
  derivedStandingOf,
  STORAGE_FORMAT_VERSION,
  tableFormats,
} from "@fluxvita/saveslot-service";
import {
  type ControlDatabase,
  openControlDatabase,
  outOfReach,
} from "@fluxvita/saveslot-store-postgres";
import { cellBackend } from "./run-server.ts";
import { logLine, type ServerRestoreIO } from "./server-command-io.ts";
import type { ServerConfig } from "./server-config.ts";
import { releaseSharedServerLock, tryShareServerLock } from "./server-lock.ts";
import { refuseFormats } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

export interface CheckDerivedTarget {
  readonly after?: string;
  readonly pauseMs: number;
  readonly timeoutS: number;
}

const DEFAULT_PAUSE_MS = 100;
const DEFAULT_TIMEOUT_S = 30;
/** Tenants read from the directory at a time, and between two lines saying where it is. */
const PAGE = 100;

/** The request, from the arguments after `check-derived`; a number is the exit code of a usage error. */
export function checkDerivedTarget(
  args: readonly string[],
  io: Pick<ServerRestoreIO, "err">,
): CheckDerivedTarget | number {
  const usage = () => {
    io.err(TEXTS.usage(TEXTS.server.checkDerivedUsage));
    return 2;
  };
  let values: Record<string, string[] | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...args],
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: {
        after: { type: "string", multiple: true },
        pause: { type: "string", multiple: true },
        timeout: { type: "string", multiple: true },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    return usage();
  }
  if (Object.values(values).some((v) => v !== undefined && (v.length > 1 || v[0] === "")))
    return usage();
  const count = (k: string, by: number, min: number, max: number) => {
    const v = values[k]?.[0];
    if (v === undefined) return by;
    const n = /^[0-9]{1,6}$/.test(v) ? Number(v) : Number.NaN;
    return n >= min && n <= max ? n : undefined;
  };
  const pauseMs = count("pause", DEFAULT_PAUSE_MS, 0, 60_000);
  const timeoutS = count("timeout", DEFAULT_TIMEOUT_S, 1, 3_600);
  if (pauseMs === undefined || timeoutS === undefined) return usage();
  const after = values["after"]?.[0];
  return { pauseMs, timeoutS, ...(after === undefined ? {} : { after }) };
}

/** Runs `saveslot server tenant check-derived`; resolves with the exit code. */
export async function serverCheckDerived(
  config: ServerConfig,
  target: CheckDerivedTarget,
  io: ServerRestoreIO,
  signal: { readonly stopped: Promise<void>; cancel(): void },
): Promise<number> {
  let db: ControlDatabase;
  try {
    db = await (io.openControl ?? ((at) => openControlDatabase(at.cell, at.database)))(
      config.control,
    );
  } catch {
    signal.cancel();
    io.err(TEXTS.server.controlUnreachable);
    return 7;
  }
  try {
    const refused = await refuseFormats(db, tableFormats(io.tableFormats), io);
    if (refused !== undefined) return refused;
    if (!(await tryShareServerLock(db))) {
      io.err(TEXTS.server.tenantLockHeld);
      return 7;
    }
    try {
      return await run(db, config, target, io, signal.stopped);
    } finally {
      await releaseSharedServerLock(db).catch(() => {});
    }
  } finally {
    signal.cancel();
    await db.close();
  }
}

async function run(
  db: ControlDatabase,
  config: ServerConfig,
  target: CheckDerivedTarget,
  io: ServerRestoreIO,
  stopped: Promise<void>,
): Promise<number> {
  let stop = false;
  void stopped.then(() => {
    stop = true;
  });
  const warn = logLine(io);
  // No upgrade steps: a tenant of an older format is refused at its opening, and left as it is.
  const backend =
    io.backend ?? cellBackend(config, () => {}, { format: STORAGE_FORMAT_VERSION, steps: [] });
  const found: Record<DerivedStanding, number> = { right: 0, behind: 0, not_checked: 0 };
  let after = target.after;
  const counts = () => ({
    checked: found.right + found.behind,
    behind: found.behind,
    notChecked: found.not_checked,
  });
  for (let first = true; ; ) {
    let page: Awaited<ReturnType<typeof activeTenantsAfter>>;
    try {
      page = stop ? [] : await activeTenantsAfter(db, after, PAGE);
    } catch (e) {
      if (!outOfReach(e)) throw e;
      io.err(TEXTS.server.controlUnreachable);
      io.out(TEXTS.server.derivedChecked(counts(), after ?? "", true));
      return 7;
    }
    for (const t of page) {
      if (!first) await Promise.race([new Promise((f) => setTimeout(f, target.pauseMs)), stopped]);
      if (stop) break;
      first = false;
      const standing = await derivedStandingOf(backend, t.ref, target.timeoutS * 1_000);
      found[standing]++;
      if (standing === "not_checked") warn("derived_not_checked", { tenant: t.id });
      after = t.id;
    }
    if (stop) {
      io.out(TEXTS.server.derivedChecked(counts(), after, true));
      return 130;
    }
    if (page.length < PAGE) break;
    io.err(TEXTS.server.derivedSoFar(counts(), after as string));
  }
  io.out(TEXTS.server.derivedChecked(counts(), after, false));
  return 0;
}
