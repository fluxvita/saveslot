// `saveslot doctor` (docs/zh-CN/spec/06-cli.md §3 step 7, §4.1, §6.2): each check passes, fails
// (with how to fix it), or is a reminder. Reminders do not fail: exit 9 only for a check that
// failed, 0 otherwise.
//
// The checks here: the home, the credentials and the run directory (this user's, 0700 / 0600, no
// links; run/ only once a start made it), the data directory there and out of a synced folder, the service answering and ready,
// its version this saveslot's, the home's single-writer lock held by the process that answers (the
// pid file names it), and a start-at-login job whose program is still there. The reminders: the
// clock behind the log's end, tables over the comfortable line or the tested one (the catalog's
// `scale`), and files in the data directory that belong to no relation (from the run directory). What the service is not there for is skipped and said so, not passed.
//
// Overdue physical deletions are reminders, read with the user session (not from `/health`, which
// anyone may read); not shown when they cannot be read. Server mode's doctor sees no tenant: its overdue
// deletions are in the service log (`deletion_overdue`).

import { execFile } from "node:child_process";
import { access, constants, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { HealthBody } from "@fluxvita/saveslot-server";
import {
  artifactRegisterFile,
  artifactRegisterProblem,
  backupControlMatches,
  checkMode,
  credentialsDir,
  hasSlotIdShape,
  readTenantDirectory,
  STRAY_FILES_RECLAIM_SHARE,
  sessionFile,
  upgradeBackupDir,
} from "@fluxvita/saveslot-service";
import { OWNER_FILE } from "@fluxvita/saveslot-store-pglite";
import { autostartFile, jobProgram, type System } from "./autostart.ts";
import { readConfig } from "./config.ts";
import { health } from "./local-request.ts";
import { daemonVersion } from "./main.ts";
import {
  clockBehind,
  looksSynced,
  type OverdueDeletion,
  overdueDeletionsOf,
  withSession,
} from "./probes.ts";
import { NODE_FLOOR_TEXT, nodeSupported } from "./runtime.ts";
import {
  lastFailureFile,
  lastStartFile,
  pidFile,
  runDir,
  socketFile,
  strayFilesFile,
} from "./service.ts";
import { overdueLine, residueLine, TEXTS } from "./texts.ts";

export type Verdict = "pass" | "fail" | "remind" | "skipped";

/** Where `doctor` writes (the service commands' `CommandIO`). */
export interface DoctorIO {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export interface Finding {
  readonly verdict: Verdict;
  /** What was checked, in a word or two. */
  readonly item: string;
  readonly says: string;
  /** For a failure: what to do. */
  readonly fix?: string;
}

/**
 * The residue clean-up not done, as the service's `/health` says it: a reminder (02-architecture §7
 * «Physical erasure on time»: a reminder, not a failure); nothing while it is done.
 */
export function residueFinding(r: HealthBody["residue"] | undefined): Finding | undefined {
  if (r === undefined) return undefined;
  return { verdict: "remind", item: "residue", says: residueLine(r) };
}

/**
 * The deletions overdue for physical erasure, as the user session reads them (02-architecture §7
 * «Physical erasure on time»; not in `/health`, which anyone may read): a reminder each, not a
 * failure (the next run tries again); nothing when there are none or they cannot be read.
 */
export function overdueFindings(
  ds: readonly OverdueDeletion[] | undefined,
  now: string,
): Finding[] {
  return (ds ?? []).map((d) => ({ verdict: "remind", item: "overdue", says: overdueLine(d, now) }));
}

/**
 * Entries deletions carried out before 0.5.0 left behind, as the service's `/health` counts them
 * (decision record residue-in-item-entries-from-carried-out-deletions.md): a reminder, not a
 * failure; nothing when there are none; skipped while the service is still working them out.
 */
export function leftInEntriesFinding(
  l: HealthBody["left_in_entries"] | undefined,
): Finding | undefined {
  if (l === undefined) return undefined;
  if (l.state === "computing")
    return { verdict: "skipped", item: "entries left", says: "still being worked out" };
  if (l.state === "failed")
    return {
      verdict: "skipped",
      item: "entries left",
      says: "could not be worked out (left_in_entries_failed in the service log); saveslot verify lists them",
    };
  if (l.state !== "done" || (l.owed === 0 && l.inconsistent === 0)) return undefined;
  return {
    verdict: "remind",
    item: "entries left",
    says: `deletions carried out before 0.5.0 left ${l.owed} to clear and ${l.inconsistent} inconsistent in item entries; saveslot verify lists them; exports made before hold them too: discard them; the inconsistent ones need a look`,
  };
}

/**
 * The copies of a value deletions carried out left behind (`/health`'s `left_values`): a reminder,
 * as above. The content is still in the log; nothing here says it will be cleared.
 */
export function leftValuesFinding(l: HealthBody["left_values"] | undefined): Finding | undefined {
  if (l === undefined) return undefined;
  if (l.state === "computing")
    return { verdict: "skipped", item: "copies left", says: "still being worked out" };
  if (l.state === "failed")
    return {
      verdict: "skipped",
      item: "copies left",
      says: "could not be worked out (left_values_failed in the service log)",
    };
  if (l.state !== "done" || (l.left === 0 && l.untold === 0)) return undefined;
  const found = [
    ...(l.left > 0 ? [`${l.left} of a deleted value`] : []),
    ...(l.untold > 0 ? [`${l.untold} that may be of one (the field was converted since)`] : []),
  ].join(" and ");
  return {
    verdict: "remind",
    item: "copies left",
    says: `deletions carried out left copies in the log: ${found}; they still go into exports and backups; saveslot verify lists them`,
  };
}

/** A path's mode problem as `checkMode` says it; undefined when it is as it should be. */
async function modeProblem(path: string, mode: 0o600 | 0o700): Promise<string | undefined> {
  try {
    await checkMode(path, mode);
    return undefined;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return TEXTS.doctorMissing(path);
    return (e as Error).message;
  }
}

interface ListedSlot {
  readonly slot: string;
  readonly slot_id: string;
  readonly tables: readonly string[];
}

/** Every slot, page by page from the catalog; undefined when it cannot be read. */
async function listSlots(home: string): Promise<ListedSlot[] | undefined> {
  const slots: ListedSlot[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const v = (await withSession(
      home,
      `/v1/slots?limit=200${cursor !== undefined ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    )) as
      | {
          slots?: { slot: string; slot_id: string; tables: { table: string }[] }[];
          next_cursor?: string;
        }
      | undefined;
    if (v === undefined || !Array.isArray(v.slots)) return undefined;
    for (const s of v.slots)
      slots.push({ slot: s.slot, slot_id: s.slot_id, tables: s.tables.map((t) => t.table) });
    if (typeof v.next_cursor !== "string") break;
    cursor = v.next_cursor;
  }
  return slots;
}

/** Every table of every slot, with its rows' scale when over the comfortable line. */
async function scaled(
  home: string,
  slots: readonly ListedSlot[],
): Promise<{ table: string; rows: number; level: string }[] | undefined> {
  const out: { table: string; rows: number; level: string }[] = [];
  for (const s of slots) {
    for (let i = 0; i < s.tables.length; i += 10) {
      const names = s.tables
        .slice(i, i + 10)
        .map(encodeURIComponent)
        .join(",");
      const v = (await withSession(
        home,
        `/v1/slots/${encodeURIComponent(s.slot)}/tables?tables=${names}`,
      )) as
        | { tables?: { table: string; profile?: { rows: number; scale?: { level: string } } }[] }
        | undefined;
      if (v === undefined || !Array.isArray(v.tables)) return undefined;
      for (const t of v.tables) {
        const level = t.profile?.scale?.level;
        if (level !== undefined) out.push({ table: t.table, rows: t.profile?.rows ?? 0, level });
      }
    }
  }
  return out;
}

/** The bytes of the files under `dir`; undefined when it cannot be read. */
async function sizeOf(dir: string): Promise<number | undefined> {
  try {
    let bytes = 0;
    for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (e.isFile()) bytes += (await stat(join(e.parentPath, e.name))).size;
    }
    return bytes;
  } catch {
    return undefined;
  }
}

/** The last start that became ready (./service.ts `lastStartFile`), when it is of its form. */
async function lastStart(home: string): Promise<{ ms: number; at: string } | undefined> {
  try {
    const v = JSON.parse(await readFile(lastStartFile(home), "utf8")) as Record<string, unknown>;
    if (typeof v["ms"] !== "number" || !Number.isSafeInteger(v["ms"]) || v["ms"] < 0)
      return undefined;
    if (typeof v["at"] !== "string" || Number.isNaN(Date.parse(v["at"]))) return undefined;
    return { ms: v["ms"], at: new Date(Date.parse(v["at"])).toISOString() };
  } catch {
    return undefined;
  }
}

/** A count and a size of files, when of that form. */
function filesOf(v: unknown): { count: number; bytes: number } | undefined {
  if (v === null || typeof v !== "object") return undefined;
  const { count, bytes } = v as Record<string, unknown>;
  return typeof count === "number" &&
    Number.isSafeInteger(count) &&
    count >= 0 &&
    typeof bytes === "number" &&
    Number.isSafeInteger(bytes) &&
    bytes >= 0
    ? { count, bytes }
    : undefined;
}

/** What the last open of the storage found (./service.ts `strayFilesFile`), when of its form. */
async function strayRecord(home: string): Promise<
  | {
      count: number;
      bytes: number;
      at: string;
      owner: string | undefined;
      backup:
        | { state: string; from: number; stray: { count: number; bytes: number } | undefined }
        | undefined;
    }
  | undefined
> {
  try {
    const v = JSON.parse(await readFile(strayFilesFile(home), "utf8")) as Record<string, unknown>;
    const count = v["count"];
    const bytes = v["bytes"];
    const at = v["at"];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return undefined;
    if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) return undefined;
    if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return undefined;
    const owner = typeof v["owner"] === "string" ? v["owner"] : undefined;
    const b = v["backup"] as Record<string, unknown> | undefined;
    const backup =
      b !== null &&
      typeof b === "object" &&
      typeof b["state"] === "string" &&
      typeof b["from"] === "number" &&
      Number.isSafeInteger(b["from"])
        ? { state: b["state"], from: b["from"], stray: filesOf(b["stray"]) }
        : undefined;
    return { count, bytes, at: new Date(Date.parse(at)).toISOString(), owner, backup };
  } catch {
    return undefined;
  }
}

/** Why the last start failed (./service.ts `lastFailureFile`), when it says. */
async function lastFailureReason(home: string): Promise<string | undefined> {
  try {
    const v = JSON.parse(await readFile(lastFailureFile(home), "utf8")) as Record<string, unknown>;
    return typeof v["reason"] === "string" ? v["reason"] : undefined;
  } catch {
    return undefined;
  }
}

/** Why the last failed start's backup was not made (./service.ts `lastFailureFile`), when it says. */
async function lastBackupFailure(home: string): Promise<string | undefined> {
  try {
    const v = JSON.parse(await readFile(lastFailureFile(home), "utf8")) as Record<string, unknown>;
    return typeof v["backup"] === "string" ? v["backup"] : undefined;
  } catch {
    return undefined;
  }
}

/** The owner token in the data directory's `saveslot.owner`: the storage's last opener. */
async function ownerToken(data: string): Promise<string | undefined> {
  try {
    const v = JSON.parse(await readFile(join(data, OWNER_FILE), "utf8")) as Record<string, unknown>;
    return typeof v["token"] === "string" ? v["token"] : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Files in the data directory that belong to no relation (06-cli §3 step 7; 02-architecture §8):
 * as the service found them the last time it opened the storage, read from the run directory, so
 * the storage is never opened here. Past a share of the data directory, or when an upgrade found
 * too little space with them there, the way to reclaim them: the backup put back when it still
 * matches the storage and holds fewer of them, an export into a new home otherwise. Still matches:
 * it matched at that open, no open came after it (the owner token in `saveslot.owner` is that
 * open's), and `control/` is what the backup holds.
 */
async function strayFinding(home: string, data: string | undefined): Promise<Finding> {
  const r = await strayRecord(home);
  if (r === undefined) {
    return { verdict: "skipped", item: "stray files", says: TEXTS.doctorStrayUnread };
  }
  if (r.count === 0)
    return { verdict: "pass", item: "stray files", says: TEXTS.doctorStrayNone(r.at) };
  const size = data !== undefined ? await sizeOf(data) : undefined;
  const reclaim =
    (size !== undefined && r.bytes > STRAY_FILES_RECLAIM_SHARE * size) ||
    (await lastBackupFailure(home)) === "no_space";
  const restore = async (): Promise<string | undefined> => {
    const b = r.backup;
    if (b?.state !== "matches" || b.stray === undefined || r.bytes <= b.stray.bytes) return;
    if (r.owner === undefined || data === undefined || (await ownerToken(data)) !== r.owner) return;
    if (!(await backupControlMatches(home, b.from))) return;
    return upgradeBackupDir(home, b.from);
  };
  const backup = reclaim ? await restore() : undefined;
  return {
    verdict: "remind",
    item: "stray files",
    says: TEXTS.doctorStray(r.count, r.bytes, r.at),
    ...(reclaim
      ? {
          fix:
            backup !== undefined ? TEXTS.doctorStrayFixBackup(backup) : TEXTS.doctorStrayFixExport,
        }
      : {}),
  };
}

/** What `node --version` says of the Node at `path` (`24.22.3`); undefined when it does not say. */
function versionOf(path: string): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(path, ["--version"], { timeout: 5_000, encoding: "utf8" }, (e, out) => {
      const m = e === null ? /^v(\d+\.\d+\.\d+)\s*$/.exec(out) : null;
      done(m?.[1]);
    });
  });
}

/** The checks, in order. */
export interface DoctorOptions {
  readonly now?: () => number;
  /** Tests: the Node version taken for this one (`process.versions.node`). */
  readonly node?: string;
  /**
   * The hosts' saveslot entries, from the CLI package (the entry package hands it in); given the
   * home, and whether the service said it is ready (its reads are asked for only then).
   */
  readonly hosts?: (home: string, ready: boolean) => Promise<readonly Finding[]>;
  /**
   * `status`: lines from the CLI package after the service's own (the entry package hands them in):
   * an installed skill older than this saveslot (06-cli §3.5 «Version»).
   */
  readonly hints?: () => Promise<readonly string[]>;
}

export async function findings(
  home: string,
  sys: System,
  o: DoctorOptions = {},
): Promise<Finding[]> {
  const out: Finding[] = [];
  const add = (f: Finding) => out.push(f);
  // `service.low_memory` as config.toml has it; unknown when the file is refused (that is the
  // start's to say, with the key).
  const wanted = await readConfig(home).then(
    (c) => c.lowMemory,
    () => undefined,
  );

  // The home and its private directories.
  const homeWrong = await modeProblem(home, 0o700);
  if (
    homeWrong !== undefined &&
    (await access(home).then(
      () => false,
      () => true,
    ))
  ) {
    add({
      verdict: "fail",
      item: "home",
      says: TEXTS.notInitialized(home).replace(/^error: /, ""),
      fix: "saveslot init",
    });
    // The hosts' entries and their skills need no home: an older skill is said, as `status` says it.
    if (o.hosts !== undefined) for (const f of await o.hosts(home, false)) add(f);
    return out;
  }
  add(
    homeWrong === undefined
      ? { verdict: "pass", item: "home", says: home }
      : { verdict: "fail", item: "home", says: homeWrong, fix: TEXTS.doctorChmod(home, "700") },
  );
  const credWrong =
    (await modeProblem(credentialsDir(home), 0o700)) ??
    (await modeProblem(sessionFile(home), 0o600));
  add(
    credWrong === undefined
      ? { verdict: "pass", item: "credentials", says: TEXTS.doctorCredentialsOk }
      : {
          verdict: "fail",
          item: "credentials",
          says: credWrong,
          fix: TEXTS.doctorCredentialsFix(home),
        },
  );
  // Made by the first start: not there yet is nothing wrong.
  const runWrong = (await access(runDir(home)).then(
    () => true,
    () => false,
  ))
    ? await modeProblem(runDir(home), 0o700)
    : undefined;
  add(
    runWrong === undefined
      ? { verdict: "pass", item: "run directory", says: TEXTS.doctorRunOk }
      : {
          verdict: "fail",
          item: "run directory",
          says: runWrong,
          fix: TEXTS.doctorChmod(runDir(home), "700"),
        },
  );

  // The data directory the home records.
  const data = await readTenantDirectory(home).then(
    (d) => d.dataDir,
    () => undefined,
  );
  if (data === undefined) {
    add({
      verdict: "fail",
      item: "data directory",
      says: TEXTS.doctorNoTenantDirectory,
      fix: "saveslot status",
    });
  } else if (
    await access(data).then(
      () => false,
      () => true,
    )
  ) {
    add({
      verdict: "fail",
      item: "data directory",
      says: TEXTS.doctorDataMissing(data),
      fix: TEXTS.doctorDataMissingFix,
    });
  } else if (looksSynced(data)) {
    add({
      verdict: "fail",
      item: "data directory",
      says: TEXTS.doctorSynced(data),
      fix: TEXTS.doctorSyncedFix,
    });
  } else {
    add({ verdict: "pass", item: "data directory", says: data });
  }

  // Files a crash or a full disk left in the data directory: from the run directory, whether the
  // service runs or not.
  if (data !== undefined) add(await strayFinding(home, data));

  // The Node this saveslot runs on: one `engines` allows.
  const node = o.node ?? process.versions.node;
  add(
    nodeSupported(node)
      ? { verdict: "pass", item: "runtime", says: `Node ${node}` }
      : {
          verdict: "fail",
          item: "runtime",
          says: TEXTS.doctorNodeOld(node, NODE_FLOOR_TEXT),
          fix: TEXTS.doctorNodeFix(NODE_FLOOR_TEXT),
        },
  );

  // The service: answering, ready, this version, holding the lock.
  const h = await health(socketFile(home));
  if (h === undefined) {
    add({ verdict: "fail", item: "service", ...notRunning(await lastFailureReason(home)) });
  } else {
    add(
      h.state === "ready"
        ? { verdict: "pass", item: "service", says: TEXTS.doctorReady(h.pid) }
        : {
            verdict: "fail",
            item: "service",
            says: TEXTS.doctorNotReady(h.state, h.reason),
            fix: notReadyFix(h.reason),
          },
    );
    const mine = daemonVersion();
    add(
      h.version === mine
        ? { verdict: "pass", item: "version", says: mine }
        : {
            verdict: "fail",
            item: "version",
            says: TEXTS.doctorVersion(h.version, mine),
            fix: TEXTS.doctorVersionFix,
          },
    );
    const pid = await readFile(pidFile(home), "utf8").then(
      (t) => t.trim(),
      () => undefined,
    );
    add(
      h.writer_lock === "held" && pid === String(h.pid)
        ? { verdict: "pass", item: "lock", says: TEXTS.doctorLockOk(h.pid) }
        : {
            verdict: "fail",
            item: "lock",
            says: TEXTS.doctorLockWrong(h.pid, pid),
            fix: TEXTS.doctorLockFix,
          },
    );
    // A residue clean-up not done (02-architecture §7 «Physical erasure on time»): a reminder, not a failure.
    const residue = residueFinding(h.residue);
    if (residue !== undefined) add(residue);
    // Deletions overdue for physical erasure (02-architecture §7): reminders, not failures, read
    // with the user session.
    for (const f of overdueFindings(
      await overdueDeletionsOf(home),
      h.eval_clock?.now ?? new Date().toISOString(),
    ))
      add(f);
    // Entries deletions carried out before 0.5.0 left behind: a reminder, not a failure.
    const left = leftInEntriesFinding(h.left_in_entries);
    if (left !== undefined) add(left);
    const copies = leftValuesFinding(h.left_values);
    if (copies !== undefined) add(copies);
    // The low-memory setting (./low-memory.ts): as the service was started, against config.toml
    // now. A reminder only: the service works either way.
    if (typeof h.low_memory === "boolean") {
      add(
        wanted === undefined || wanted === h.low_memory
          ? { verdict: "pass", item: "memory", says: TEXTS.doctorMemory(h.low_memory) }
          : {
              verdict: "remind",
              item: "memory",
              says: TEXTS.doctorMemoryDiffers(h.low_memory, wanted),
              fix: TEXTS.doctorMemoryFix,
            },
      );
    }
  }

  // A start-at-login job, when there is one: its program still there.
  const job = await jobProgram(sys);
  if (job !== undefined) {
    const gone: string[] = [];
    // Node must run; the service's entry is a file Node reads.
    for (const [i, p] of job.paths.entries()) {
      if (
        await access(p, i === 0 ? constants.X_OK : constants.R_OK).then(
          () => false,
          () => true,
        )
      )
        gone.push(p);
    }
    // The Node it runs, when there: one `engines` allows (./runtime.ts).
    const jobNode = gone.length === 0 ? job.paths[0] : undefined;
    const jobVersion = jobNode !== undefined ? await versionOf(jobNode) : undefined;
    add(
      gone.length > 0
        ? {
            verdict: "fail",
            item: "start at login",
            says: TEXTS.doctorJobGone(job.file, gone),
            fix: "saveslot service install",
          }
        : jobVersion !== undefined && !nodeSupported(jobVersion)
          ? {
              verdict: "fail",
              item: "start at login",
              says: TEXTS.doctorJobNodeOld(
                job.file,
                jobNode as string,
                jobVersion,
                NODE_FLOOR_TEXT,
              ),
              fix: TEXTS.doctorJobNodeFix(NODE_FLOOR_TEXT),
            }
          : { verdict: "pass", item: "start at login", says: job.file },
    );
    // Its command line has the low-memory setting as it was at `service install`.
    if (gone.length === 0 && wanted !== undefined && job.lowMemory !== wanted) {
      add({
        verdict: "remind",
        item: "start at login",
        says: TEXTS.doctorJobMemoryDiffers(job.file, job.lowMemory, wanted),
        fix: TEXTS.doctorJobMemoryFix,
      });
    }
  } else if (autostartFile(sys) !== undefined) {
    // No job: nothing to check; said, so that its absence is not read as a pass.
    add({ verdict: "skipped", item: "start at login", says: TEXTS.doctorNoJob });
  }

  // The hosts' entries: each host's own look-up.
  if (o.hosts !== undefined) for (const f of await o.hosts(home, h?.state === "ready")) add(f);

  // The application-layer storage's isolation (02-architecture §8 «Application-layer storage»):
  // local mode has the first layer only, restricted SQL resolving names through the kernel.
  add({ verdict: "pass", item: "application-layer storage", says: TEXTS.doctorAppLayersLocal });
  // No role for restricted SQL in local mode (02-architecture §7 «Restricted SQL on PostgreSQL»).
  add({ verdict: "pass", item: "restricted SQL", says: TEXTS.doctorSqlRoleLocal });
  // The Artifact deletion register (12-artifacts/04-lifecycle §2): a file that cannot be read stops
  // the tenant's opening; it is never rebuilt, as that would forget deletions.
  const register = artifactRegisterFile(join(home, "control"));
  const problem = artifactRegisterProblem(register);
  add(
    problem === undefined
      ? { verdict: "pass", item: "Artifact deletion register", says: register }
      : {
          verdict: "fail",
          item: "Artifact deletion register",
          says: TEXTS.doctorArtifactRegisterBad(register, problem.reason),
          fix: TEXTS.doctorArtifactRegisterFix,
        },
  );

  // The reminders, from the service when it is ready.
  if (h?.state !== "ready") {
    add({
      verdict: "skipped",
      item: "clock, data scale, slot names",
      says: TEXTS.doctorNeedsService,
    });
    return out;
  }
  const end = (await withSession(home, "/v1/log/end")) as
    | { seq?: unknown; recorded_at?: unknown }
    | undefined;
  const logEnd = typeof end?.recorded_at === "string" ? end.recorded_at : undefined;
  const now = h.eval_clock !== undefined ? Date.parse(h.eval_clock.now) : (o.now ?? Date.now)();
  const behind = clockBehind(logEnd, now);
  add(
    behind === undefined
      ? { verdict: "pass", item: "clock", says: TEXTS.doctorClockOk }
      : {
          verdict: "remind",
          item: "clock",
          says: TEXTS.doctorClockBehind(Math.floor(behind / 60_000)),
        },
  );
  // The tenant as a whole (02-architecture «Capacity limits and measured values»): the log's end, the data
  // directory's size, the last cold start. Said, not judged: no line is drawn for them yet.
  add({
    verdict: "pass",
    item: "data",
    says: TEXTS.doctorData(
      typeof end?.seq === "number" ? end.seq : undefined,
      data !== undefined ? await sizeOf(data) : undefined,
      await lastStart(home),
    ),
  });
  const slots = await listSlots(home);
  const tables = slots === undefined ? undefined : await scaled(home, slots);
  if (tables === undefined) {
    add({ verdict: "skipped", item: "data scale", says: TEXTS.doctorScaleUnread });
  } else if (tables.length === 0) {
    add({ verdict: "pass", item: "data scale", says: TEXTS.doctorScaleOk });
  } else {
    for (const t of tables) {
      add({
        verdict: "remind",
        item: "data scale",
        says: TEXTS.doctorScale(t.table, t.rows, t.level),
      });
    }
  }
  // A slot named before slot names of a slot ID's shape were refused (04-contract «slot»): where a
  // parameter takes a name or an ID, its name is resolved as an ID. Renaming it is the fix.
  if (slots === undefined) {
    add({ verdict: "skipped", item: "slot names", says: TEXTS.doctorScaleUnread });
  } else {
    const shaped = slots.filter((s) => hasSlotIdShape(s.slot));
    if (shaped.length === 0)
      add({ verdict: "pass", item: "slot names", says: TEXTS.doctorSlotNamesOk });
    for (const s of shaped) {
      add({
        verdict: "remind",
        item: "slot names",
        says: TEXTS.doctorSlotNameLikeId(s.slot, s.slot_id),
        fix: TEXTS.doctorSlotNameLikeIdFix,
      });
    }
  }
  return out;
}

/**
 * What to do about a service that is not ready, by its reason: a home a newer saveslot wrote (its
 * store, or its anchor file) is opened with that version, and its anchor file is not repaired or
 * deleted (02-architecture §8); otherwise, the log.
 */
export function notReadyFix(reason: string | undefined): string {
  return newer(reason) ? TEXTS.doctorNewerFix : TEXTS.doctorNotReadyFix;
}

const newer = (reason: string | undefined): boolean =>
  reason === "format_too_new" || reason === "anchor_too_new";

/**
 * A service not running, by why its last start failed: a home a newer saveslot wrote is said, with
 * what to do about it, rather than to start it again (02-architecture §8).
 */
export function notRunning(lastFailure: string | undefined): { says: string; fix: string } {
  return newer(lastFailure)
    ? { says: TEXTS.doctorNotRunningNewer(lastFailure as string), fix: TEXTS.doctorNewerFix }
    : { says: TEXTS.doctorNotRunning, fix: "saveslot start" };
}

/** `saveslot doctor`: the findings, one a line; 9 when any failed. */
export async function doctor(
  home: string,
  io: DoctorIO,
  sys: System,
  o: DoctorOptions = {},
): Promise<number> {
  const all = await findings(home, sys, o);
  for (const f of all) {
    io.out(TEXTS.doctorLine(f.verdict, f.item, f.says));
    if (f.fix !== undefined) io.out(TEXTS.doctorFix(f.fix));
  }
  const failed = all.filter((f) => f.verdict === "fail").length;
  const reminders = all.filter((f) => f.verdict === "remind").length;
  io.out(TEXTS.doctorSummary(failed, reminders));
  return failed > 0 ? 9 : 0;
}
