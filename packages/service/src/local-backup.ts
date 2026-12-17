// The local mode's backup before a storage format upgrade (02-architecture §8 «格式版本、导出、导入与
// 恢复», «The backup before an upgrade»): an upgrade cannot be undone (an older version refuses the newer format), so
// before the first step the tenant's data directory and `<home>/control/` are copied next to the
// home, as `<home name>.format-<from>-backup/`, with `data/` and `control/` in it.
//
// The backend calls this with PGlite shut down and the data directory's lock held (store-pglite
// `beforeUpgrade`), so the copy is of the store as it is and nothing writes it meanwhile. Every
// file call is awaited, one after another: the service's event loop is not held while a large
// directory is copied (`/health` answers, a stop is heard). The copy
// is made under `<…>-backup.partial/`, every file and directory fsynced, then renamed into place and
// the parent fsynced: a crash half way leaves a `.partial`, never taken for a backup, removed at the
// next try.
//
// A backup already in place is reused when it is of this very state: `backup.json` in it records
// the ends of what the store holds that only grow (the log's last event and its header hash, the
// largest `n` of `read_log`) and a digest of `control/`. Equal: the upgrade after it failed or
// stopped, and the backup is still the store's state before the upgrade. Different, or no record:
// an older version used the data since, and the backup is not overwritten (`backup_differs`).

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import type { TenantRef, TenantStore } from "@fluxvita/saveslot-kernel";
import { controlDir } from "./local-control-plane.ts";

/** The record a backup keeps of the state it was made of. */
export const BACKUP_RECORD = "backup.json";

/** Where the backup before upgrading from format `from` goes: next to the home. */
export const upgradeBackupDir = (home: string, from: number): string => {
  const h = resolve(home);
  return join(dirname(h), `${basename(h)}.format-${from}-backup`);
};

/** The ends a store gives before its upgrade (store-pglite `UpgradeAhead`). */
export interface UpgradeMarks {
  readonly logEnd: { readonly seq: number; readonly hash: string } | null;
  readonly readsEnd: number | null;
}

/** What the backend says before upgrading (store-pglite `UpgradeAhead`). */
export interface UpgradeAheadOf {
  readonly dir: string;
  readonly from: number;
  readonly to: number;
  readonly marks: UpgradeMarks;
  /**
   * The files of the data directory that belong to no relation (store-pglite `StrayFiles`);
   * undefined when they could not be compared.
   */
  readonly stray: StrayFilesOf | undefined;
}

/** Files in the data directory that belong to no relation: how many, their total size. */
export interface StrayFilesOf {
  readonly count: number;
  readonly bytes: number;
}

/**
 * Past this share of the data directory, `saveslot doctor` gives the way to reclaim the files that
 * belong to no relation, not only their number and size (06-cli §3 step 7; a kernel constant, an
 * initial value).
 */
export const STRAY_FILES_RECLAIM_SHARE = 0.01;

/**
 * The backup next to the home against the store at this open (the check of «A backup already there»): of this
 * very state, of other data, or none there. One that matches says the files that belong to no
 * relation its data directory holds (its `backup.json`'s `stray`), when it records them: putting it
 * back reclaims only what the data directory holds beyond them.
 */
export type BackupFound =
  | { readonly state: "matches"; readonly from: number; readonly stray?: StrayFilesOf }
  | { readonly state: "differs" | "none"; readonly from: number };

/**
 * A backend the local tenant opens with: the storage port's, and the hook before an upgrade
 * (store-pglite `PgliteBackend`).
 */
export interface LocalStorageBackend {
  open(
    tenant: TenantRef,
    opts: {
      readonly create?: boolean;
      readonly beforeUpgrade?: (ahead: UpgradeAheadOf) => Promise<void>;
      readonly onStrayFiles?: (
        stray: StrayFilesOf | undefined,
        owner: string,
      ) => void | Promise<void>;
    },
  ): Promise<TenantStore>;
}

/** What differs between a backup in place and the store now. */
export type BackupDiffers = "log" | "reads" | "control" | "record";

/**
 * Why there is no backup: not enough space; one in place of other data; a symbolic link in the data
 * directory or `control/` (not followed, not copied as a link: a backup stands on its own, and
 * neither PGlite nor the home makes one); the copy failed (with its error's code).
 */
export type LocalBackupErrorCode = "no_space" | "backup_differs" | "link" | "copy_failed";

export class LocalBackupError extends Error {
  override readonly name = "LocalBackupError";
  readonly code: LocalBackupErrorCode;
  /** With `backup_differs`: what differs. */
  readonly differs: readonly BackupDiffers[];
  /** With `copy_failed`: the file system error's code (`EACCES`, `ENOSPC`, …), when it has one. */
  readonly errno: string | undefined;
  /** With `no_space`: the files in the data directory that belong to no relation, when there are. */
  readonly stray: StrayFilesOf | undefined;
  constructor(
    code: LocalBackupErrorCode,
    message: string,
    opts: {
      readonly differs?: readonly BackupDiffers[];
      readonly errno?: string;
      readonly stray?: StrayFilesOf;
      readonly cause?: unknown;
    } = {},
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.code = code;
    this.differs = opts.differs ?? [];
    this.errno = opts.errno;
    this.stray = opts.stray;
  }
}

/** What the backup reports, for the service's log (never a stored value). */
export type BackupEvent =
  | "upgrade_backup_made"
  | "upgrade_backup_reused"
  | "upgrade_backup_skipped";

export interface LocalBackupOptions {
  readonly home: string;
  /** No backup: the upgrade goes on without one, and `upgrade_backup_skipped` says so. */
  readonly skip?: boolean;
  readonly onEvent?: (
    event: BackupEvent,
    fields: Readonly<Record<string, string | number>>,
  ) => void;
  /**
   * Told what backup is next to the home against the store now (`BackupFound`), before the space
   * is checked, and again once a backup is made; `saveslot doctor` reads it for the way to reclaim
   * files that belong to no relation.
   */
  readonly onBackupFound?: (found: BackupFound) => void | Promise<void>;
  /** @internal Tests only: the free bytes of the file system `path` is on (statfs otherwise). */
  readonly freeBytes?: (path: string) => number | Promise<number>;
  /**
   * @internal Tests only: awaited after each file is copied, with its path in the backup (to fail
   * half way, or to hold the copy there).
   */
  readonly afterCopy?: (path: string) => void | Promise<void>;
  /**
   * The service is stopping: the copy halts after the file in hand, leaving `.partial` (removed at
   * the next try), and the upgrade does not begin.
   */
  readonly signal?: AbortSignal;
  /** @internal Tests only: awaited just before `.partial` is renamed to the backup's name. */
  readonly beforeRename?: () => void | Promise<void>;
}

/**
 * The backend's `beforeUpgrade` for a local home: makes (or reuses) the backup, or with `skip`
 * only says there is none. Space for the upgrade itself is checked on every path, the backup's as
 * well where one is made. Throws `LocalBackupError` when the upgrade must not go on.
 */
export function localBackupBeforeUpgrade(
  o: LocalBackupOptions,
): (ahead: UpgradeAheadOf) => Promise<void> {
  return async (ahead) => {
    try {
      await backUp(o, ahead);
    } catch (e) {
      if (e instanceof LocalBackupError) throw e;
      const errno = errnoOf(e);
      throw new LocalBackupError(
        "copy_failed",
        `the backup could not be made: ${(e as Error).message}`,
        { cause: e, ...(errno !== undefined ? { errno } : {}) },
      );
    }
  };
}

/**
 * Free space left for the upgrade itself, in data directories (02-architecture §8 «Space»): its new
 * tables and indexes, the rows it rewrites, and its write-ahead log, which PGlite keeps for the whole
 * step (no checkpoint inside its one transaction); the old log tables are freed only at the commit.
 * Measured for the step from format 5 to 6 on a synthetic store of the log alone (60,000 events,
 * 900,000 blocks; the log is the most of a home, and the step copies all of it): 322 MB before, a
 * peak of 1,045 MB, so 2.24 times the directory more, 528 MB of it WAL. Three keeps a margin above it.
 */
export const UPGRADE_ROOM_FACTOR = 3;

async function backUp(o: LocalBackupOptions, ahead: UpgradeAheadOf): Promise<void> {
  const fields = { from: ahead.from, to: ahead.to };
  const control = controlDir(o.home);
  const done = upgradeBackupDir(o.home, ahead.from);
  const partial = `${done}.partial`;
  const parent = dirname(done);
  const freeOf = async (path: string) => (o.freeBytes ?? freeBytes)(path);
  // The upgrade itself, on the data directory's file system, whatever is done about the backup:
  // of the directory less the files that belong to no relation, which the step does not copy.
  const dataBytes = await treeBytes(ahead.dir);
  const upgradeBytes = UPGRADE_ROOM_FACTOR * Math.max(0, dataBytes - (ahead.stray?.bytes ?? 0));
  const stray = ahead.stray !== undefined && ahead.stray.count > 0 ? ahead.stray : undefined;
  // `holdsData`: the need is on the data directory's file system, where the stray files are.
  const room = async (needs: readonly { path: string; bytes: number; holdsData: boolean }[]) => {
    for (const n of needs) {
      const free = await freeOf(n.path);
      if (free < n.bytes) {
        const named = n.holdsData ? stray : undefined;
        throw new LocalBackupError(
          "no_space",
          `not enough free space for the backup and the upgrade: ${n.bytes} bytes needed on the file system of ${n.path}, ${free} free${
            named !== undefined
              ? `; the data directory holds ${named.count} ${named.count === 1 ? "file" : "files"} that belong to no relation, ${named.bytes} bytes, left by a crash or a full disk: saveslot doctor says how to reclaim them`
              : ""
          }`,
          named !== undefined ? { stray: named } : {},
        );
      }
    }
  };
  const found = async (state: BackupFound["state"]) =>
    o.onBackupFound?.(
      state === "matches"
        ? { state, from: ahead.from, ...withStray(await keptStray(join(done, BACKUP_RECORD))) }
        : { state, from: ahead.from },
    );
  // A copy a crash left is never a backup: gone first, whatever follows.
  await rm(partial, { recursive: true, force: true });
  if (o.skip === true) {
    await found((await exists(done)) ? await stateOf(o.home, done, ahead) : "none");
    await room([{ path: ahead.dir, bytes: upgradeBytes, holdsData: true }]);
    o.onEvent?.("upgrade_backup_skipped", fields);
    return;
  }
  const record = await recordOf(o.home, ahead);
  if (await exists(done)) {
    const differs = await compare(join(done, BACKUP_RECORD), record);
    await found(differs.length > 0 ? "differs" : "matches");
    if (differs.length > 0) {
      throw new LocalBackupError(
        "backup_differs",
        `a backup is already at ${done}, of other data than this (${differs.join(", ")} differ): move it away, or go back to it first`,
        { differs },
      );
    }
    await room([{ path: ahead.dir, bytes: upgradeBytes, holdsData: true }]);
    o.onEvent?.("upgrade_backup_reused", fields);
    return;
  }
  await found("none");
  const backupBytes = dataBytes + (await treeBytes(control));
  await room(
    (await stat(parent)).dev === (await stat(ahead.dir)).dev
      ? [{ path: parent, bytes: backupBytes + upgradeBytes, holdsData: true }]
      : [
          { path: parent, bytes: backupBytes, holdsData: false },
          { path: ahead.dir, bytes: upgradeBytes, holdsData: true },
        ],
  );
  await mkdir(partial, { mode: 0o700 });
  const each = async (path: string) => {
    await o.afterCopy?.(path);
    o.signal?.throwIfAborted();
  };
  await copyTree(ahead.dir, join(partial, "data"), each);
  await copyTree(control, join(partial, "control"), each);
  o.signal?.throwIfAborted();
  // The record before the rename: a backup under its own name always has one.
  await writeFile(join(partial, BACKUP_RECORD), `${JSON.stringify(record)}\n`, { mode: 0o600 });
  await fsyncPath(join(partial, BACKUP_RECORD));
  await fsyncPath(partial);
  await o.beforeRename?.();
  await rename(partial, done);
  await fsyncPath(parent);
  await found("matches");
  o.onEvent?.("upgrade_backup_made", { ...fields, bytes: backupBytes });
}

/** What a backup's `backup.json` records of the store before its upgrade. */
async function recordOf(home: string, ahead: UpgradeAheadOf): Promise<Record<string, unknown>> {
  return {
    format: 1,
    from: ahead.from,
    to: ahead.to,
    log_end: ahead.marks.logEnd,
    reads_end: ahead.marks.readsEnd,
    control: await treeDigest(controlDir(home)),
    // What its data directory holds that belongs to no relation, when compared: not part of what
    // decides whether a backup matches (`compare`), only of what putting it back reclaims.
    ...(ahead.stray !== undefined
      ? { stray: { count: ahead.stray.count, bytes: ahead.stray.bytes } }
      : {}),
  };
}

const withStray = (stray: StrayFilesOf | undefined): { stray?: StrayFilesOf } =>
  stray !== undefined ? { stray } : {};

/** The files that belong to no relation a backup's record says its data directory holds. */
async function keptStray(file: string): Promise<StrayFilesOf | undefined> {
  try {
    const s = (JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>)["stray"] as
      | Record<string, unknown>
      | undefined;
    const count = s?.["count"];
    const bytes = s?.["bytes"];
    return typeof count === "number" &&
      Number.isSafeInteger(count) &&
      count >= 0 &&
      typeof bytes === "number" &&
      Number.isSafeInteger(bytes) &&
      bytes >= 0
      ? { count, bytes }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the backup made before upgrading from format `from` still holds this home's `control/`:
 * its record's digest against the directory now. What cannot be read counts as not: it only decides
 * what `saveslot doctor` advises.
 */
export async function backupControlMatches(home: string, from: number): Promise<boolean> {
  try {
    const kept = JSON.parse(
      await readFile(join(upgradeBackupDir(home, from), BACKUP_RECORD), "utf8"),
    ) as Record<string, unknown>;
    return kept["control"] === (await treeDigest(controlDir(home)));
  } catch {
    return false;
  }
}

/**
 * The backup at `done` against the store now, when the upgrade goes on without a backup: of this
 * very state or not. What cannot be read of it (a link in `control/`, say) counts as differing:
 * it only decides what `saveslot doctor` advises, never the upgrade.
 */
async function stateOf(
  home: string,
  done: string,
  ahead: UpgradeAheadOf,
): Promise<"matches" | "differs"> {
  try {
    const differs = await compare(join(done, BACKUP_RECORD), await recordOf(home, ahead));
    return differs.length > 0 ? "differs" : "matches";
  } catch {
    return "differs";
  }
}

/** What differs between the record kept at `file` and `now`. */
async function compare(file: string, now: Record<string, unknown>): Promise<BackupDiffers[]> {
  let kept: Record<string, unknown>;
  try {
    kept = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  } catch {
    return ["record"];
  }
  if (kept === null || typeof kept !== "object" || kept["format"] !== 1) return ["record"];
  const differs: BackupDiffers[] = [];
  if (JSON.stringify(kept["log_end"]) !== JSON.stringify(now["log_end"])) differs.push("log");
  if (kept["reads_end"] !== now["reads_end"]) differs.push("reads");
  if (kept["control"] !== now["control"]) differs.push("control");
  if (kept["from"] !== now["from"]) differs.push("record");
  return differs;
}

/** A symbolic link where a file or a directory was to be: `link`. */
function linkFound(path: string): LocalBackupError {
  return new LocalBackupError(
    "link",
    `${path} is a symbolic link: a backup copies files and directories only; put the file or directory itself there`,
  );
}

/** The files under `root`, by their paths from it, sorted. */
async function filesOf(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const name of (await readdir(dir)).sort()) {
      const p = join(dir, name);
      const st = await lstat(p);
      if (st.isSymbolicLink()) throw linkFound(p);
      if (st.isDirectory()) await walk(p);
      else if (st.isFile()) out.push(relative(root, p));
      else throw new Error(`${p} is neither a file nor a directory`);
    }
  };
  if ((await lstat(root)).isSymbolicLink()) throw linkFound(root);
  await walk(root);
  return out;
}

/** SHA-256 of every file under `root`: its path and its content, in path order. */
export async function treeDigest(root: string): Promise<string> {
  const h = createHash("sha256");
  for (const f of await filesOf(root)) {
    const body = await readFile(join(root, f));
    h.update(`${f}\0${body.length}\0`);
    h.update(body);
  }
  return h.digest("hex");
}

async function treeBytes(root: string): Promise<number> {
  let n = 0;
  for (const f of await filesOf(root)) n += (await stat(join(root, f))).size;
  return n;
}

async function freeBytes(path: string): Promise<number> {
  const s = await statfs(path);
  return Number(s.bavail) * Number(s.bsize);
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

/** Copies `from` to `to` (new), each file and directory with its mode, each fsynced, in order. */
async function copyTree(
  from: string,
  to: string,
  afterCopy?: (path: string) => void | Promise<void>,
): Promise<void> {
  const top = await lstat(from);
  if (top.isSymbolicLink()) throw linkFound(from);
  await mkdir(to, { mode: top.mode & 0o777 });
  for (const name of (await readdir(from)).sort()) {
    const src = join(from, name);
    const dst = join(to, name);
    const st = await lstat(src);
    if (st.isSymbolicLink()) throw linkFound(src);
    if (st.isDirectory()) {
      await copyTree(src, dst, afterCopy);
    } else if (st.isFile()) {
      await copyFile(src, dst, constants.COPYFILE_EXCL);
      await chmod(dst, st.mode & 0o777);
      await fsyncPath(dst);
      await afterCopy?.(dst);
    } else {
      throw new Error(`${src} is neither a file nor a directory`);
    }
  }
  await fsyncPath(to);
}

/** fsyncs a file or a directory. */
async function fsyncPath(path: string): Promise<void> {
  const h = await open(path, constants.O_RDONLY);
  try {
    await h.sync();
  } finally {
    await h.close();
  }
}

/** A file system error's code, when it has one (`EACCES`, `ENOSPC`, …). */
function errnoOf(e: unknown): string | undefined {
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && /^E[A-Z0-9]+$/.test(code) ? code : undefined;
}
