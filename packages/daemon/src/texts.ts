// Every static text the service commands print (docs/zh-CN/spec/06-cli.md §3, §4.1, §6.3), here
// and nowhere else. No text holds a token or user data; paths are the user's own home.
//
// Words: to a person, "connection instance" (the MCP texts tell the agent of "a connection"); in a
// sentence, "the saveslot service", and "saveslot service:" only as the label of a status line.

import { dirname } from "node:path";
import type { HealthBody } from "@fluxvita/saveslot-server";
import type {
  DeletionInProgress as DeletionInProgressText,
  DeletionPreview as DeletionPreviewText,
  DeletionResidue as DeletionResidueText,
  DeletionStatus as DeletionStatusText,
  DowngradePlan,
  EndedSessions,
  FingerprintDifference,
  FingerprintItem,
  HandleKeyFileError,
  RestoreErrorCode,
  TableGroup,
} from "@fluxvita/saveslot-service";
import { BUILTIN_LOCALE } from "@fluxvita/saveslot-store-postgres/internal/locale";
import { type ConfigEntry, type ConfigProblem, KEYS } from "./config.ts";
import type { OverdueDeletion } from "./probes.ts";
import type { ServerConfigProblem } from "./server-config.ts";

/**
 * A call sent with no answer back (05-surfaces §11; the request key, 04-contract §14): what to do
 * when whether it was carried out is not known.
 */
const UNKNOWN_OUTCOME =
  "whether the call was carried out is not known. Sending the same call again, as it was, is safe: a write already carried out is answered as a replay, not done twice. If the call had an idempotency_key, send it with that same value; do not make up a new one.";

const counted = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What disabling an account did (06-cli §4.1): the sessions that ended, and what comes back. */
const disabledSays = (ended: EndedSessions): string =>
  `every credential of its tenant is refused until it is enabled again; ended ${counted(ended.webSessions, "web session")} and ${counted(ended.userSessions, "user session")}, and its web logins; its connections were not revoked`;
const ENABLED_SAYS = "its connections authenticate again; the person signs in again";

/** Why the backup before an upgrade was not made (02-architecture §8), as `start` learns it. */
export interface BackupFailure {
  /** As the service log's `backup=` has it: `no_space`, `backup_differs`, `link`, `copy_failed`. */
  readonly why: string;
  /** Where the backup goes, next to the home. */
  readonly dir: string;
  /** With `copy_failed`: the file system's error code. */
  readonly code?: string;
}

const BACKUP_NO_SPACE =
  "Free disk space on the disk of the home, and of the data directory when it is elsewhere: the backup takes about as much as the data directory, and the upgrade needs about three times as much again while it runs. Then run saveslot start again. Files a crash or a full disk left in the data directory may hold part of the space: saveslot doctor says so, and how to reclaim them.";

/**
 * What starting without a backup saves, and what not: the space for the upgrade itself is checked
 * all the same, so where space is, or may be, the cause, it is said.
 */
function withoutBackup(f: BackupFailure | undefined): string {
  switch (f?.why) {
    case "backup_differs":
    case "link":
      break;
    case "copy_failed":
      if (f.code === "ENOSPC" || f.code === "EDQUOT") return WITHOUT_BACKUP_SPACE;
      break;
    default:
      return WITHOUT_BACKUP_SPACE;
  }
  return "To upgrade without a backup, run saveslot start --no-upgrade-backup; there is then no copy to go back to.";
}

const WITHOUT_BACKUP_SPACE =
  "saveslot start --no-upgrade-backup upgrades without a backup, and then there is no copy to go back to; it still needs about three times the size of the data directory free.";

/** The cause of a backup not made, and what to do; every cause when it is not known. */
function backupCause(f: BackupFailure | undefined): string {
  switch (f?.why) {
    case "no_space":
      return `There is not enough free disk space. ${BACKUP_NO_SPACE}`;
    case "backup_differs":
      return `There is a backup at ${f.dir} already, of other data than the store has now, and SaveSlot does not overwrite it. Move it to another place (do not delete it: it may be the only copy of what it holds), then run saveslot start again.`;
    case "link":
      return "There is a symbolic link in the data directory or in control/, and a backup copies only files and directories. Put the file or directory itself in the link's place, then run saveslot start again.";
    case "copy_failed":
      switch (f.code) {
        case "ENOSPC":
        case "EDQUOT":
          return `The disk filled up while the backup was being copied (${f.code}). ${BACKUP_NO_SPACE}`;
        case "EACCES":
        case "EPERM":
        case "EROFS":
          return `SaveSlot has no permission for it (${f.code}). The backup goes to ${f.dir}: check that you can write in ${dirname(f.dir)}, and that you can read every file in the home and the data directory. Then run saveslot start again.`;
        default:
          return `Copying the data to ${f.dir} failed${f.code !== undefined ? ` (${f.code})` : ""}. Deal with that error, then run saveslot start again.`;
      }
    default:
      return "The service log says why: backup=no_space (not enough free disk space: free some), backup=copy_failed (the copy failed, code= being the error: EACCES, a directory you cannot write in or a file you cannot read; ENOSPC, the disk is full), backup=link (a symbolic link in the data directory or control/: put the file or directory itself in its place), or backup=backup_differs (a backup of other data is already next to the home, <home>.format-<n>-backup: move it to another place, do not delete it). Deal with that, then run saveslot start again.";
  }
}

/** The settings of the deployment's fingerprint, as a refusal names them (06-cli §4.1). */
const FINGERPRINT_SETTING: Readonly<Record<FingerprintItem, string>> = {
  trusted_proxies: "SAVESLOT_TRUSTED_PROXIES",
  public_url: "SAVESLOT_PUBLIC_URL",
  allowed_origins: "SAVESLOT_ALLOWED_ORIGINS",
  identity:
    "the login (SAVESLOT_IDENTITY_*: set or not, the issuer, the login address, the key IDs)",
  handle_keys: "the key IDs in SAVESLOT_HANDLE_KEY_FILE",
  deletion_grace: "SAVESLOT_TENANT_DELETION_GRACE",
  cell: "the database server of SAVESLOT_CELL_DATABASE_URL",
  app_role: "SAVESLOT_APP_ROLE",
  sql_role: "SAVESLOT_SQL_ROLE",
  web: "SAVESLOT_WEB and SAVESLOT_WEB_ORIGIN",
  api_aliases: "SAVESLOT_API_ALIASES",
  artifact_url: "SAVESLOT_ARTIFACT_URL",
  viewer_url: "SAVESLOT_VIEWER_URL",
  trust_verified_email: "SAVESLOT_TRUST_VERIFIED_EMAIL",
  verify_email_url: "SAVESLOT_VERIFY_EMAIL_URL",
  web_help_url: "SAVESLOT_WEB_HELP_URL",
  web_home_url: "SAVESLOT_WEB_HOME_URL",
  host_return_url: "SAVESLOT_HOST_RETURN_URL",
  recent_login_seconds: "SAVESLOT_RECENT_LOGIN_SECONDS",
};

/** The keys `config set` takes (`used` in `KEYS`), in `KEYS` order, as `config --help` and its refusal name them. */
const SETTABLE_KEYS = [...KEYS]
  .filter(([, spec]) => spec.used)
  .map(([key]) => key)
  .join(", ");

/**
 * Why a process had the server lock only shared: a server running, or another start at the same
 * moment, the two not told apart (02-architecture §9 «Not had alone, it waits»).
 */
/** The control database's groups of tables, as an error names them. */
const TABLES = {
  control: "control plane",
  oauth: "remote authorization",
  accounts: "local accounts",
  external: "external login",
  web: "web viewer",
} as const;

const NOT_ALONE =
  "another SaveSlot server runs on this control database, one is still stopping (it lets go of the server lock only once it has exited, after SAVESLOT_SHUTDOWN_DRAIN and its closing: wait for it to exit, then start), or another saveslot server start was starting at the same moment.";

/** How long past `due` it is at `now`, coarsely: minutes, hours or days. */
function overdueFor(due: string, now: string): string {
  const ms = Math.max(0, Date.parse(now) - Date.parse(due));
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

/**
 * A deletion overdue for physical erasure, in one line (`saveslot status`, `saveslot doctor`;
 * 02-architecture §7 «Physical erasure on time»): its kind, its ID, its due time and how long past
 * it; no slot name.
 */
export function overdueLine(d: OverdueDeletion, now: string): string {
  const kind = d.kind === "slot" ? "whole-slot deletion" : "deletion";
  return `${kind} ${d.deletion} overdue for physical erasure: due ${d.due_at}, ${overdueFor(d.due_at, now)} past it (tried again)`;
}

/**
 * The residue clean-up not done, in one line (`saveslot status`, `saveslot doctor`): from which
 * tombstone, why, when it is tried again, and what held it, the step whose lock wait ran out, or what
 * is missing, or what is left. A run that failed (`why: "failed"`) points to the service log, which has the error's
 * code.
 */
export function residueLine(r: NonNullable<HealthBody["residue"]>): string {
  const held = (r.holders ?? [])
    .map((h) =>
      [
        h.kind,
        h.database ?? "(no database)",
        h.pid !== undefined ? `pid ${h.pid}` : undefined,
        h.name,
      ]
        .filter((x) => x !== undefined)
        .join(" "),
    )
    .join("; ");
  return [
    r.why === "failed"
      ? `clean-up failed since tombstone ${r.from} (${r.at}; residue_cleanup_failed in the service log)`
      : `clean-up not done since tombstone ${r.from} (${r.why}, ${r.at})`,
    r.missing !== undefined && r.missing.length > 0
      ? `missing ${r.missing.join(", ")}: not ${r.left === undefined ? "" : "wholly "}done in place until supplied`
      : undefined,
    held !== "" ? `held by ${held}` : undefined,
    r.left?.includes("write_ahead_log") === true
      ? "the tenant's own database is cleaned up, the server's write-ahead log is not"
      : undefined,
    r.step === undefined
      ? undefined
      : r.why === "disk_full"
        ? `no room on the disk at ${r.step}`
        : r.why === "rewrite_cut_off"
          ? `connection lost at ${r.step}`
          : `lock wait ran out at ${r.step}`,
    r.next_at !== undefined ? `tried again at ${r.next_at}` : undefined,
  ]
    .filter((x) => x !== undefined)
    .join("; ");
}

/**
 * A deletion the restore made up, as `server restore` lists it (06-cli `saveslot server restore`):
 * its ID, and for a whole slot's deletion its slot, with, as they apply, when it is due again and how
 * it is cancelled, that the backup is older than the slot, and the privacy deletions carried out
 * with it. IDs, times and the command only: no slot name.
 */
export function madeUp(
  id: string,
  slots:
    | readonly {
        readonly deletion: string;
        readonly slotId: string;
        readonly did: string;
        readonly slotInLog: boolean;
        readonly dueAt?: string;
        readonly alsoExecuted?: readonly string[];
      }[]
    | undefined,
): string {
  const w = slots?.find((x) => x.deletion === id);
  if (w === undefined) return id;
  const more = [
    ...(w.did === "confirmed" && w.dueAt !== undefined
      ? [`due ${w.dueAt}; cancel with saveslot deletion cancel ${id}`]
      : []),
    ...(w.slotInLog ? [] : ["the backup is older than the slot"]),
    ...(w.did === "executed" && w.alsoExecuted !== undefined && w.alsoExecuted.length > 0
      ? [`carried out with it: ${w.alsoExecuted.join(", ")}`]
      : []),
  ];
  return `${id} (whole slot ${w.slotId})${more.length > 0 ? `: ${more.join("; ")}` : ""}`;
}

/**
 * A refused restore of which something is written, by this run or an earlier one that stopped
 * partway (`RestoreRefusal.beforeWriting` false): what stands instead of "nothing was changed".
 */
const RESTORE_BEGUN =
  "This restore has begun and is not finished: what it wrote so far stays, and the tenant does not serve until it is finished";

/** The one backup to put back while a restore is in progress (`RESTORE_AGAIN`). */
const SAME_BACKUP = "put back the same backup the restore began on";

/**
 * The way on from there: another database put in place while the restore is in progress may have a
 * deletion still in its grace period carried out, or the restore refused halfway (06 §4.1). The one
 * there now may be such a one already.
 */
const RESTORE_AGAIN = `Go on with the database this restore began on: run this command again on it. If another was put in its place since, first ${SAME_BACKUP}. If it is refused again, report it`;

/** The way on where the restored database is one this saveslot cannot make the deletions up on. */
const restoreOtherBackup = (beforeWriting: boolean): string =>
  beforeWriting
    ? "Nothing was done. Put back a newer backup of this tenant and run this command again, or put back the database it had before the restore"
    : `${RESTORE_BEGUN}. ${RESTORE_AGAIN}`;

/**
 * The way on where an executed deletion's places hold content (`positions_not_cleared`), nothing
 * written. The registry's list of places may come from another timeline, where a `seq` given twice
 * was the deletion's and is another's in this backup: a good backup. A restore of one that has the
 * deleted source data and not the deletion makes the deletion again, and the list with it, in place
 * of what the entry had of the events that backup has. So the last such one, which has the most of
 * them: a place in an event an older one has not stays. Only entries of a release before 0.7.0 are so: from
 * then on an entry has the events its places are in (03-deletion «Listed positions are recognized by
 * their events»).
 */
const POSITIONS_WAY_ON =
  "Nothing was changed; the tenant does not serve until a restore is finished. The backup itself may be good: after several restores, the places an earlier version put in the registry for a deletion can be other content's in this backup. Once 0.7.0 or later has opened the tenant, no new entries of this kind arise. The way on, with the server not started in between: put back the last backup taken before these deletions that has all that they deleted, and run this command; once it is done, put this backup back and run this command again. Where no backup has all of it, do this for each deletion in turn, the earliest first: the refusal then names the ones left. If a deletion stays named, do the same with an older such backup; if none helps, report it. Or put back the database it had before the restore";

/** What a deletion done after the former server was declared gone says of it. */
const DECLARED_GONE =
  "the operator declared the database server the tenant's databases were on gone for good, and the server in use has none of them. It is not known whether SaveSlot had dropped all of them on the former one, and its clean-up was not run there.";
const DECLARED_MOVED =
  "The operator declared the database server the tenant's databases were on gone for good; SaveSlot found them on the server in use, and after the deletion's drop none of them is left there.";

/** What a deletion done says of the tenant's databases, but where the former server was declared gone. */
const DATABASES_GONE =
  "The tenant's database was there when the deletion started; after the deletion's drop, none of the tenant's databases is left on its server.";
const DATABASE_MISSING_AT_START =
  "The tenant's database was not there when the deletion started (--database-missing); what became of it is not known to SaveSlot.";
const CREATION_UNFINISHED = "The tenant's creation had not finished when the deletion started";
const FOUND_AT_THE_DROP =
  "If a database of the tenant's name was on its server at the deletion's drop, it was dropped too.";
/**
 * Only what is recorded: the storage as it was at the start (`noMeta`, `prior`) and what the drop
 * leaves, not who dropped a database (another may have, before the drop). A record that does not say
 * how the storage was has nothing said of it.
 */
const databasesOf = (d: {
  readonly declared?: "gone" | "moved";
  readonly noMeta?: boolean;
  readonly prior?: "creating" | "active";
}) => [
  ...(d.prior === "creating"
    ? [
        d.noMeta === true
          ? `${CREATION_UNFINISHED}, and it had no storage.`
          : `${CREATION_UNFINISHED}.`,
      ]
    : d.noMeta === true
      ? [DATABASE_MISSING_AT_START]
      : []),
  ...(d.declared === "moved" ? [DECLARED_MOVED] : []),
  ...(d.declared !== undefined || d.noMeta === undefined
    ? []
    : [d.noMeta ? FOUND_AT_THE_DROP : DATABASES_GONE]),
];

/** Why a deletion waits at its next step, and what it waits for. */
const deletionWaits = (d: DeletionInProgressText): string => {
  const at =
    d.state === "deleting" ? "when the server was last started" : "when its deletion began";
  switch (d.waiting) {
    case "other_server":
      return ` (other_server: the cell is on another database server than the one recorded ${at}; ${
        d.state === "deleting"
          ? "put the cell's address back, or, if the change is meant, stop and start the servers"
          : d.declared === "gone"
            ? "you declared that one gone; the servers look at the one they were last started on, and finish the rest"
            : "the tenant's databases there are not known to be dropped, and it waits until the cell's address is put back, or, once that server is gone for good, until you start the deletion again with --database-missing"
      })`;
    case "databases_unrecognized":
      return " (databases_unrecognized: the database server its databases were on was declared gone, and the server in use has databases of the tenant's name that are not known to be this tenant's under this deletion; nothing was dropped: look at them, and drop them there by hand if they are the tenant's; the deletion then goes on by itself)";
    case "identity_unreadable":
      return " (identity_unreadable: SaveSlot's role may no longer read the database server's system identifier, by which the server was recorded; grant it EXECUTE on pg_control_system() again, in the cell's maintenance database and in the tenant's, and the deletion goes on by itself)";
    default:
      return "";
  }
};

/** Where a deletion not done and not withdrawn is, with why it waits and whether it is overdue. */
const deletionState = (d: DeletionInProgressText): string => {
  const state =
    d.state === "deleting"
      ? `in its grace period${d.waiting === undefined ? "" : ", past its due time"}${deletionWaits(d)}`
      : d.state === "purging"
        ? `being carried out${deletionWaits(d)}`
        : `waiting to be confirmed (${d.reason ?? "freeze_missing"}: ${
            d.reason === "database_missing"
              ? "the tenant's database is not there; an operator is to see to it"
              : d.reason === "withdrawal_pending"
                ? "the withdrawal is recorded; the servers finish it"
                : "start it again to carry it out"
          })`;
  return `${state}${d.overdue ? ", overdue" : ""}${d.noMeta === true ? ", started without the tenant's storage" : ""}`;
};

interface DerivedCounts {
  readonly checked: number;
  readonly behind: number;
  readonly notChecked: number;
}

export const TEXTS = {
  initDone: (home: string) =>
    [
      `Created ${home} (0700)`,
      "  data/          your records (the database files)",
      "  control/       SaveSlot's own keys and records of connection instances",
      "  credentials/   the user session token (0600)",
      "  run/           the service's runtime (0700): saveslot.lock, saveslot.pid, saveslot.sock, saveslot.log",
    ].join("\n"),
  rotated: "The user session token was replaced; the old one no longer works.",
  syncedFolder: (dir: string) =>
    `Warning: ${dir} looks like a folder a sync service (iCloud Drive, Dropbox and the like) keeps; a database there can be damaged by the sync. Consider saveslot init --data-dir elsewhere.`,
  alreadyInitialized: (home: string) =>
    `error: ${home} is initialized already; nothing was changed. To replace the user session token: saveslot stop, then saveslot init --rotate-session`,
  dataDirNotEmpty: (path: string) =>
    `error: the data directory ${path} is not empty; nothing was changed. saveslot init makes a new home only, with a new, empty data directory. If it is another home's data directory, keep using that home (saveslot --home <that home> …). To bring that data into a new home: saveslot --home <that home> export -o <file>; init the new home with an empty data directory; then saveslot --home <new home> import <file>.`,
  serviceRunningForInit:
    "error: the SaveSlot service is running on this home; nothing was changed. Stop it first: saveslot stop",
  notInitialized: (home: string) => `error: ${home} is not initialized. Run: saveslot init`,
  initHomeMode: (path: string, mode: string, entries: number | undefined) =>
    `error: ${path} cannot be SaveSlot's home as it is: its mode is ${mode}, and SaveSlot's home must be 0700 (only you can read it). ${
      entries === 0
        ? `It is empty: chmod 700 ${path}, or remove it and let SaveSlot make it.`
        : entries === undefined
          ? `chmod 700 ${path} if it is meant to be SaveSlot's home.`
          : `It already holds ${entries} ${entries === 1 ? "entry" : "entries"}: if it is meant to be SaveSlot's home, chmod 700 ${path}; if not, give another path with --home.`
    } Then run the command again.`,
  initLink: (path: string) =>
    `error: ${path} is a symbolic link; SaveSlot's home is a directory of its own. Give the directory it points to with --home, or put a directory in the link's place, then run the command again.`,
  initParent: (path: string, above: string) =>
    `error: ${path} cannot be made: ${above} is not a directory this user can write. Make ${path} yourself (mode 0700), or give another path with --home, then run the command again.`,
  initAboveLink: (path: string, above: string, why: string) =>
    `error: ${path} cannot be made: ${above} is a symbolic link that ${why}. Point it at a directory or remove it, or give another path with --home, then run the command again.`,
  initOtherUser: (path: string) =>
    `error: ${path} belongs to another user; SaveSlot's home is yours alone. Give another path with --home, then run the command again.`,
  initMode: (path: string, why: string) =>
    `error: ${path} cannot be used as it is: ${why}. SaveSlot makes its directories 0700 and its files 0600, all its own: put it right (chmod), then run the command again.`,
  initInTheWay: (path: string, code: string) =>
    `error: ${path} is in the way (${code}): SaveSlot makes a directory there. Move it away, then run the command again.`,
  initSubLink: (path: string) =>
    `error: ${path} is a symbolic link; SaveSlot keeps a directory of its own there. Put a directory in the link's place (or remove the link), then run the command again.`,
  initSubMode: (path: string, mode: string) =>
    `error: ${path} has mode ${mode}; SaveSlot keeps it 0700 (only you can read it): chmod 700 ${path}, then run the command again.`,
  started: (pid: number, socket: string) =>
    `The SaveSlot service started in the background · pid ${pid} · listening on ${socket}`,
  alreadyRunning: (pid: number) => `The SaveSlot service is running already · pid ${pid}`,
  versionMismatch: (running: string, mine: string) =>
    `error: the running SaveSlot service is version ${running}, this SaveSlot is ${mine}. Run saveslot stop, then start again.`,
  startFailed: (reason: string) =>
    `error: the SaveSlot service did not start (${reason}). The service log is in run/saveslot.log under the home.`,
  /** A data directory put elsewhere is not the user's alone (06 §3, §8.1). */
  startDataDirOpen:
    "error: the SaveSlot service did not start (data_dir_permissions): the data directory set with --data-dir is open to others, not yours, or a link. Make it a directory of yours with mode 0700 (chmod 700 on it; its path is data_dir in control/tenant.json under the home), then start again.",
  /** The store is of another storage format (02-architecture §8 «Format versions, export, import and restore»): what to do. */
  startFormatTooOld:
    "error: the SaveSlot service did not start (format_too_old): the store was made by a development version of SaveSlot, in a storage format this one does not open and does not migrate. Initialize a new home with this version.",
  startFormatTooNew:
    "error: the SaveSlot service did not start (format_too_new): the store was made by a newer SaveSlot. Upgrade SaveSlot to open it.",
  /**
   * The anchor file a newer release wrote (02-architecture §8): of a newer format, or with a
   * deletion register entry this version does not know; nothing changed.
   */
  startAnchorTooNew:
    "error: the SaveSlot service did not start (anchor_too_new): the anchor file (control/anchor.json) was written by a newer SaveSlot. Upgrade SaveSlot to open it; do not repair or delete the file.",
  /** The store's format upgraded at the start (02-architecture §8): each step, as it begins. */
  startUpgrading: (from: number, to: number, step: string | undefined) =>
    `Upgrading the store from storage format ${from} to ${to}${step !== undefined ? ` (step ${step})` : ""}; waiting for it to finish, however long it takes.`,
  /** The upgrade goes on without the backup before it (02-architecture §8): said once. */
  upgradeBackupSkipped:
    "warning: the store is upgraded without a backup (upgrade.backup = false, or --no-upgrade-backup). Once upgraded, older versions of SaveSlot cannot open it, and there is no copy to go back to.",
  /**
   * The backup before an upgrade not made (02-architecture §8): that nothing changed, why, and what
   * to do. With the cause not known, each cause as the service log names it.
   */
  startUpgradeBackupFailed: (f?: BackupFailure) =>
    `error: the SaveSlot service did not start (upgrade_failed): the backup made before the store's storage format is upgraded was not made. Nothing was upgraded, and your data was not changed. ${backupCause(f)} The service log is in run/saveslot.log under the home. ${withoutBackup(f)}`,
  /** An upgrade that failed (02-architecture §8): what is left, and what to do. */
  startUpgradeFailed: (step: string | undefined) =>
    `error: the SaveSlot service did not start (upgrade_failed): upgrading the store's storage format failed${step !== undefined ? ` at step ${step}` : ""}. That step was undone; the steps before it stay done. The service log (run/saveslot.log under the home) gives the database's error code when the database refused the step (53100: the disk is full): deal with that (free disk space), then start again, and the upgrade goes on from that step. With no error code there, the step failed in SaveSlot itself: this version cannot upgrade the store; report it, and keep using the version that wrote the store, or go back to the backup made before the upgrade.`,
  /** `why` names the platform and what is needed (the store's message). */
  platformUnsupported: (why: string) => `error: ${why}.`,
  startHomeUnusable: (code: string) =>
    `error: the SaveSlot service was not started: the home cannot be used (${code}). Check that it is a directory you can read and write, with run/ a directory in it.`,
  startTimedOut: (pid: number) =>
    `error: the SaveSlot service did not become ready in time; its process ${pid} is still running (it may be recovering). Check later with saveslot status; the service log is in run/saveslot.log under the home.`,
  notRunning: "The SaveSlot service is not running.",
  stopped: (pid: number) => `The SaveSlot service stopped (pid ${pid}).`,
  stopHint:
    "An MCP host that connects again starts it again; to stop it for good, set mcp.autostart = false or remove saveslot from the host.",
  stopUnverified:
    "error: the home's lock is held but the service does not answer on its socket (starting, or stuck); no signal was sent. Try again shortly.",
  stopPidMismatch:
    "error: the pid file does not name the process that answers on the socket; no signal was sent.",
  stopTimedOut: (pid: number) => `error: the SaveSlot service (pid ${pid}) did not stop in time.`,
  startedAgain:
    "A SaveSlot service holds the home again: one was started meanwhile (an MCP host connecting starts it). See saveslot status.",
  statusNotAnswering: "SaveSlot service: not answering (starting, or stuck)",
  statusNotRunning: "SaveSlot service: not running",
  statusLastFailure: (reason: string, at: string, step?: string) =>
    `  the last start failed: ${reason}${step !== undefined ? ` at step ${step} of the storage format upgrade` : ""} at ${at}. The service log is in run/saveslot.log under the home.`,
  status: (s: {
    readonly state: string;
    readonly reason: string | undefined;
    /** The upgrade of the store's format, while it runs or when it failed. */
    readonly upgrade:
      | { readonly from: number; readonly to: number; readonly step?: string }
      | undefined;
    readonly version: string;
    readonly mine: string;
    readonly pid: number;
    readonly since: string;
    /** The test clock's moment, when the service runs on one. */
    readonly evalClock?: string;
    readonly home: string;
    readonly data: string | undefined;
    readonly socket: string;
    readonly pending: number | undefined;
    readonly lock: boolean;
    /** Whether the service runs with the low-memory setting (service.low_memory), when it says. */
    readonly lowMemory?: boolean;
    /** How far this computer's clock is behind the log's end, when it is by more than the limit. */
    readonly behindMs: number | undefined;
    readonly logEnd: string | undefined;
    /** The last residue clean-up not done, when the service says one is. */
    readonly residue?: HealthBody["residue"];
    /** The deletions overdue for physical erasure, when the service gives them, and the time now. */
    readonly overdue?: { readonly deletions: readonly OverdueDeletion[]; readonly now: string };
  }) =>
    [
      ...(s.evalClock !== undefined
        ? [`eval clock: ${s.evalClock} (not the system clock: an evaluation run)`]
        : []),
      `SaveSlot service: ${s.state}${s.reason !== undefined ? ` (${s.reason})` : ""}`,
      ...(s.upgrade !== undefined
        ? [
            `  upgrade   storage format ${s.upgrade.from} to ${s.upgrade.to}${
              s.upgrade.step !== undefined
                ? `, ${s.state === "failed" ? "failed at" : "at"} step ${s.upgrade.step}`
                : ""
            }`,
          ]
        : []),
      `  version   ${s.version} (this SaveSlot: ${s.mine})`,
      `  pid       ${s.pid}, since ${s.since}`,
      ...(s.lock ? [`  lock      the home's single-writer lock, held by pid ${s.pid}`] : []),
      ...(s.lowMemory !== undefined
        ? [
            s.lowMemory
              ? "  memory    low (service.low_memory on: V8's baseline compiler only)"
              : "  memory    standard (service.low_memory off)",
          ]
        : []),
      `  home      ${s.home}`,
      `  data      ${s.data ?? "unknown"}`,
      `  socket    ${s.socket}`,
      `  pending   ${s.pending === undefined ? "unknown" : s.pending}`,
      ...(s.residue !== undefined ? [`  residue   ${residueLine(s.residue)}`] : []),
      ...(s.overdue?.deletions ?? []).map(
        (d: OverdueDeletion) => `  overdue   ${overdueLine(d, s.overdue?.now ?? d.due_at)}`,
      ),
      ...(s.behindMs !== undefined
        ? [
            `warning: this computer's clock is ${Math.floor(s.behindMs / 60_000)} minutes behind the log's end (${s.logEnd}). New events are recorded at the log's end until the clock catches up; check the system clock.`,
          ]
        : []),
    ].join("\n"),
  usage: (message: string) => `error: ${message}`,
  /** `--help` of each service command (06 §4.1, §4.2): what it does and its options. */
  commandHelp: {
    init: "usage: saveslot init [--data-dir <dir>] [--rotate-session]\n  create the SaveSlot home (the service's files and the user session); --rotate-session issues a new session token",
    start:
      "usage: saveslot start [--foreground] [--no-upgrade-backup]\n  start the local SaveSlot service in the background (--foreground: in this terminal; --no-upgrade-backup: upgrade the store's storage format, when it needs it, without backing it up first)",
    stop: "usage: saveslot stop\n  stop the local SaveSlot service; an MCP host that connects again starts it again",
    status:
      "usage: saveslot status\n  whether the local SaveSlot service runs, its version, home, socket and open pending items",
    config: `usage: saveslot config get [<key>] | config set <key> <value>\n  every setting in effect and where it comes from; set one of ${SETTABLE_KEYS}`,
    mcp: "usage: saveslot mcp [--record <dir>]\n  the stdio bridge an MCP host runs; needs SAVESLOT_TOKEN (a token from saveslot connect)",
    doctor:
      "usage: saveslot doctor\n  check the home, its credentials and run directory, the data directory, the service, its version and lock, the start at login; remind of the clock and of large tables",
    service:
      "usage: saveslot service install | uninstall\n  start the SaveSlot service at login (macOS: a launchd agent; Linux: a systemd user service), or no longer",
  },

  // `saveslot doctor` (06 §3 step 7, §4.1): a line a check, a fix under each failure.
  doctorLine: (verdict: "pass" | "fail" | "remind" | "skipped", item: string, says: string) =>
    `${{ pass: "pass    ", fail: "FAIL    ", remind: "remind  ", skipped: "skipped " }[verdict]}${item}: ${says}`,
  doctorFix: (fix: string) => `        fix: ${fix}`,
  doctorSummary: (failed: number, reminders: number) =>
    `${failed === 0 ? "No check failed" : `${failed} ${failed === 1 ? "check" : "checks"} failed`}; ${reminders} ${reminders === 1 ? "reminder" : "reminders"} (a reminder is not a failure).`,
  doctorMissing: (path: string) => `${path} is not there`,
  doctorChmod: (path: string, mode: string) =>
    `chmod ${mode} ${path} (it must be this user's, not a link)`,
  doctorCredentialsOk: "credentials/ 0700, the session file 0600",
  doctorCredentialsFix: (home: string) =>
    `chmod 700 ${home}/credentials and chmod 600 ${home}/credentials/session; if the session file is gone: saveslot stop, then saveslot init --rotate-session`,
  doctorRunOk: "run/ 0700: the socket and the lock are this user's only",
  doctorNodeOld: (node: string, floor: string) =>
    `Node ${node} is below what SaveSlot needs (${floor}): JSON.parse there can misread an escaped object key`,
  doctorNodeFix: (floor: string) => `install Node ${floor}, then run SaveSlot from it`,
  doctorNoTenantDirectory: "the home's tenant directory (control/tenant.json) cannot be read",
  doctorDataMissing: (dir: string) => `${dir}, the data directory the home records, is not there`,
  doctorDataMissingFix:
    "put the data directory back where the home records it (SaveSlot never makes a new one in its place)",
  doctorSynced: (dir: string) =>
    `${dir} looks like a folder a sync service (iCloud Drive, Dropbox and the like) keeps; a database there can be damaged by the sync`,
  doctorSyncedFix:
    "keep SaveSlot's data out of synced folders: a new home with saveslot init --data-dir elsewhere",
  doctorNotRunning: "the SaveSlot service is not running",
  doctorNotRunningNewer: (reason: string) =>
    `the SaveSlot service is not running: its last start failed (${reason}), as a newer SaveSlot wrote this home`,
  doctorReady: (pid: number) => `the SaveSlot service is ready (pid ${pid})`,
  doctorNotReady: (state: string, reason: string | undefined) =>
    `the SaveSlot service is ${state}${reason !== undefined ? ` (${reason})` : ""}`,
  doctorNotReadyFix: "see saveslot status and the service log, run/saveslot.log under the home",
  doctorNewerFix:
    "a newer SaveSlot wrote this home: upgrade SaveSlot to open it. Do not repair or delete control/anchor.json: it remembers deletions, and without it deleted content could come back",
  doctorVersion: (running: string, mine: string) =>
    `the SaveSlot service running is version ${running}; this SaveSlot is ${mine}`,
  doctorVersionFix: "saveslot stop, then saveslot start",
  doctorLockOk: (pid: number) =>
    `the home's single-writer lock is held by the service (pid ${pid})`,
  doctorLockWrong: (pid: number, file: string | undefined) =>
    `the service (pid ${pid}) does not hold the home's single-writer lock as its pid file says (${file ?? "no pid file"})`,
  doctorLockFix: "saveslot stop, then saveslot start",
  doctorJobGone: (file: string, gone: readonly string[]) =>
    `${file} runs ${gone.join(" and ")}, which ${gone.length === 1 ? "is" : "are"} not there (a Node or SaveSlot moved or removed)`,
  doctorJobNodeOld: (file: string, node: string, version: string, floor: string) =>
    `${file} runs ${node}, which is Node ${version}: below what SaveSlot needs (${floor})`,
  doctorJobNodeFix: (floor: string) =>
    `install Node ${floor}, then run saveslot service install with it to write the job anew`,
  doctorNoJob:
    "not installed (saveslot service install); an MCP host starts the service when it connects",
  doctorNeedsService: "not checked: the SaveSlot service is not ready",
  doctorClockOk: "not behind the log's end",
  doctorClockBehind: (minutes: number) =>
    `this computer's clock is ${minutes} minutes behind the log's end; new events are recorded at the log's end until it catches up. Check the system clock`,
  doctorScaleUnread: "not checked: the catalog could not be read",
  doctorData: (
    seq: number | undefined,
    bytes: number | undefined,
    start: { ms: number; at: string } | undefined,
  ) =>
    [
      seq !== undefined ? `the log's end at #${seq}` : "the log's end not to be had",
      bytes !== undefined
        ? `the data directory ${(bytes / 1024 / 1024).toFixed(1)} MiB`
        : "the data directory's size not to be had",
      start !== undefined
        ? `the last cold start ${(start.ms / 1000).toFixed(1)} s (${start.at})`
        : "no record of a cold start",
    ].join("; "),
  doctorScaleOk: "every table within the comfortable line",
  doctorStrayUnread:
    "not checked: no record yet of the files in the data directory (written each time the service opens the storage)",
  doctorStrayNone: (at: string) => `no file in the data directory outside the database (${at})`,
  doctorStray: (count: number, bytes: number, at: string) =>
    `${count} ${count === 1 ? "file" : "files"} in the data directory belong${count === 1 ? "s" : ""} to nothing in the database, ${(bytes / 1024 / 1024).toFixed(1)} MiB (${at}); a crash or a full disk during an upgrade, a table rebuild or a clean-up left them, and SaveSlot never deletes them itself`,
  doctorStrayFixBackup: (backup: string) =>
    `the backup made before the upgrade, ${backup}, still matches this storage and holds fewer of these files: stop the service, put its data/ and control/ back in the home (data/ where the home records the data directory), and start again to upgrade once more`,
  doctorStrayFixExport:
    "putting the backup back is not advised (it would lose what was written since, it holds these files too, or there is none): export with a SaveSlot version that opens this storage (saveslot export > file), make a new home with this version (saveslot init --home <new>), and import into it (saveslot import file)",
  doctorSlotNamesOk: "no slot name has the shape of a slot ID",
  doctorArtifactRegisterBad: (
    file: string,
    reason: "register_corrupt" | "register_too_new" | "register_unreadable",
  ) =>
    reason === "register_too_new"
      ? `${file} is of a format newer than this SaveSlot knows: the service does not open the data`
      : reason === "register_unreadable"
        ? `${file} cannot be opened as a file (a directory there, or no permission): the service does not open the data`
        : `${file} is not of its form: the service does not open the data`,
  doctorArtifactRegisterFix:
    "upgrade SaveSlot if a newer one wrote it; otherwise put back the control directory from the backup taken with the data. Do not delete the file: it remembers deleted Artifacts, and without it a restore would bring them back",
  doctorAppLayersLocal:
    "the first layer of isolation (local mode): restricted SQL reaches only the kernel's tables",
  doctorSqlRoleLocal:
    "kept to what it may read by its allowlist alone (local mode): a database role for it is the server mode's",
  doctorSlotNameLikeId: (name: string, id: string) =>
    `the slot ${name} (${id}) has a name of the shape of a slot ID: where a name or an ID is taken, that name is read as an ID`,
  doctorSlotNameLikeIdFix: "rename the slot: submit a schema draft with rename_to",
  doctorScale: (table: string, rows: number, level: string) =>
    `${table}: ${rows} rows, ${level === "beyond_tested" ? "beyond the largest size tested" : "over the comfortable line"}; SaveSlot is built for records at a person's pace: keep summaries, and the raw series where it comes from`,
  // `saveslot server …` (06 §4.1 «Operations commands for self-hosted servers», «Server mode configuration»). A text names a
  // variable, never its value: a connection URL may hold a password.
  server: {
    usage:
      "usage: saveslot server init [--user <name> [--password-file <path>]] | start | restore --tenant <tenant> | --user <name> | user add|list|disable|enable|passwd | web revoke-all | tenant delete | tenant check-derived | downgrade",
    webUsage: "usage: saveslot server web revoke-all",
    downgradeUsage: "usage: saveslot server downgrade [--yes]",
    downgradeNeedsAlone:
      "error: a server runs on this control database, or an upgrade does: stop every process first. Nothing was done",
    downgradeRefused: (tables: TableGroup) =>
      `error: the control database's ${tables} tables are of a format this version does not take back: only the step from 0.7.0's to this version's is taken back in place. To go further back, put back the backups taken before the upgrade. Nothing was done`,
    downgradeNoTables:
      "error: this database has none of SaveSlot's tables: is SAVESLOT_CONTROL_DATABASE_URL the right one? Nothing was done",
    downgradeNothing:
      "The control database's tables are of the formats of 0.7.0 already: nothing to do",
    downgradePlan: (p: DowngradePlan) =>
      [
        "This takes the control database's tables back in place, for SaveSlot 0.7.0 to run on them:",
        ...p.groups.map((g) => `  ${g.tables}: format ${g.from} to ${g.to}`),
        "What is lost:",
        `  ${p.links} ${p.links === 1 ? "link" : "links"} to Artifacts: every one of them stops working for good, also for people who have opened it. After an upgrade, send the new link`,
        `  ${p.publicArtifacts} public ${p.publicArtifacts === 1 ? "Artifact" : "Artifacts"}: no longer public. 0.7.0 does not list them, and they do not count towards the 20 shares an Artifact may have`,
        `  ${p.unopenedShares} ${p.unopenedShares === 1 ? "share" : "shares"} the other person has not opened yet. In 0.7.0 each is in the owner's list as a share with an unknown account: it gives nobody access, and counts towards the 20 until the owner removes it`,
        "  the email addresses of the people Artifacts are shared with, and the owner's address as they see it",
        "Shares people have opened stay in force: in 0.7.0 they find them in the list of what is shared with them.",
        "Starting this version again upgrades the tables again; what was lost does not come back.",
      ].join("\n"),
    downgradeAsk: "Take the tables back? [y/N] ",
    downgradeNeedsYes:
      "error: this asks for a confirmation, and there is no terminal to ask on: pass --yes. Nothing was done",
    downgraded: (p: DowngradePlan) =>
      `Done: ${p.groups.map((g) => `${g.tables} is of format ${g.to}`).join(", ")}. Start SaveSlot 0.7.0 now, not this version`,
    webRevoked: (r: { sessions: number; codes: number; pending: number; public: number }) =>
      `Voided ${r.sessions} web ${r.sessions === 1 ? "session" : "sessions"} and ${r.codes} one-time ${r.codes === 1 ? "code" : "codes"} of the web viewer, and ${r.pending} ${r.pending === 1 ? "operation" : "operations"} waiting for confirmation; stopped ${r.public} public ${r.public === 1 ? "Artifact" : "Artifacts"}`,
    userUsage:
      "usage: saveslot server user add <name> [--password-file <path>] | list | disable <name> | enable <name> | passwd <name> [--password-file <path>]; with the external login: disable|enable --subject <account ID> [--issuer <issuer>]",
    userTakesName: (sub: string) => `saveslot server user ${sub} takes one account name`,
    passwordFileOnce: "--password-file takes one path, once",
    initPasswordFileWithoutUser:
      "--password-file is for the first user's password: give --user <name> with it",
    initUserOnce: "--user takes one name, once",
    userExternal:
      "error: the external login manages the accounts (SAVESLOT_IDENTITY_* are set); saveslot server init --user and every saveslot server user subcommand but disable and enable (by --subject) are for the built-in local accounts. Nothing was done",
    userSubjectLocal:
      "--subject and --issuer name an account of the external login, which is not configured (SAVESLOT_IDENTITY_* are not set); name a local account instead",
    externalDisabled: (issuer: string, subject: string, ended: EndedSessions) =>
      `Disabled the account ${subject} of ${issuer}: ${disabledSays(ended)}`,
    externalEnabled: (issuer: string, subject: string) =>
      `Enabled the account ${subject} of ${issuer}: ${ENABLED_SAYS}`,
    externalTenantDeleting: (issuer: string, subject: string) =>
      `error: the tenant of the account ${subject} of ${issuer} is being deleted: withdraw the deletion first (saveslot server tenant delete --cancel <deletion>); nothing was done`,
    externalUnknown: (issuer: string, subject: string) =>
      `error: there is no account ${subject} of ${issuer} (it has not signed in here yet, or the issuer is another). Nothing was done`,
    noPasswordSource:
      "error: there is no terminal to ask the password on; give --password-file <path>. Nothing was done",
    passwordFileRefused: (
      code: "missing" | "not_a_file" | "open_to_others" | "unreadable" | "empty",
    ) =>
      `error: the file --password-file names ${
        {
          missing: "is not there",
          not_a_file: "is not a regular file (a pipe is not taken)",
          open_to_others: "is open to others; take every permission from others (chmod o= on it)",
          unreadable:
            "cannot be read: give this process's user read permission, and check the path (a loop of links, a name too long, a part that is not a directory)",
          empty: "has no password on its first line",
        }[code]
      }. Nothing was done`,
    /** What a refusal says was left: nothing, or (`init --user`, after its tables) the account only. */
    nothingDone: "nothing was done",
    tenantUsage:
      "usage: saveslot server tenant delete --tenant <tenant> | --user <name> | --subject <account ID> [--issuer <issuer>] [--preview] [--grace <seconds>] [--yes] [--database-missing] | --cancel <deletion> | --status <deletion or tenant> | --list; --grace is 0 to 1814400",
    countUsage: (what: "derived" | "left") =>
      `usage: saveslot server tenant check-${what} [--after <tenant>] [--pause <ms>] [--timeout <seconds>]; --pause is 0 to 60000 (100 by default), --timeout, for each tenant, 1 to 3600 (30 by default)`,
    /** The three numbers; `cut`: it did not come to the last tenant. */
    derivedChecked: (
      what: "derived" | "left",
      n: DerivedCounts,
      after: string | undefined,
      cut: boolean,
    ) =>
      [
        `Tenants checked: ${n.checked}`,
        what === "left"
          ? `With content deletions of earlier versions left: ${n.behind}`
          : `With a derived table that is not what its rule gives: ${n.behind}`,
        `Not checked: ${n.notChecked}`,
        ...(cut
          ? [
              after === undefined || after === ""
                ? "Stopped before the first tenant."
                : `Stopped. To go on from there: saveslot server tenant check-${what} --after ${after} (its numbers add to these)`,
            ]
          : []),
      ].join("\n"),
    derivedSoFar: (what: "derived" | "left", n: DerivedCounts, after: string) =>
      `so far: ${n.checked} checked, ${n.behind} ${what === "left" ? "with some left" : "behind"}, ${n.notChecked} not checked; at ${after}`,
    clearLeftUsage: "usage: saveslot server tenant clear-left --tenant <tenant ID> [--yes]",
    /** Where the blocks are and of which kind, never what they hold. */
    leftToClear: (
      tenant: string,
      left: readonly { readonly seq: number; readonly path: string; readonly kind: string }[],
    ) =>
      [
        `Content deletions of earlier versions left in tenant ${tenant}: ${left.length}`,
        ...(["group_key", "decision", "summary"] as const).flatMap((kind) => {
          const of = left.filter((b) => b.kind === kind);
          return of.length === 0
            ? []
            : [
                kind === "group_key"
                  ? "  group keys of derived tables, the deleted text itself:"
                  : kind === "decision"
                    ? "  hashes of decisions, from which something short can be found by trying:"
                    : "  hashes of cancelled deletions, from which something short can be found by trying:",
                ...of.map((b) => `    #${b.seq} ${b.path}`),
              ];
        }),
        "Clearing it cannot be undone. Backups and export files made before still have it, and such a backup can then only be restored with this version or a later one; in rare histories it cannot be restored at all. Make a new backup right after clearing.",
      ].join("\n"),
    leftAsk: "Clear it? [y/N] ",
    leftNeedsYes: "error: there is no terminal to ask on; give --yes to clear it. Nothing was done",
    leftNone: "No content deletions of earlier versions left. Nothing was done",
    leftCleared: (n: number) => `Cleared: ${n}`,
    leftNotServed: (why: string) =>
      `error: the server would not open this tenant now (${why}), so nothing may be written to it; what stands in the way comes first, such as a restore to finish. Nothing was done`,
    leftRefused: (why: "not_found" | "older_format" | "changed") =>
      why === "not_found"
        ? "error: no such tenant in use here; nothing was done"
        : why === "older_format"
          ? "error: the tenant's storage is of an older format; it is upgraded when the server opens it. Nothing was done"
          : "error: what is left changed meanwhile; look at it again. Nothing was done",
    tenantUserExternal:
      "error: with the external login configured, there are no local account names: name the account with --subject <account ID> [--issuer <issuer>], or the tenant with --tenant; nothing was done",
    tenantLockHeld:
      "error: a restore or an upgrade of the control database holds the server lock alone; try again once it is done. Nothing was done",
    tenantDeleteRefused: (
      code: "not_found" | "refused" | "unavailable",
      why: string | undefined,
    ): string => {
      if (code === "not_found") {
        return "error: no such tenant, account or deletion here; nothing was done";
      }
      switch (why) {
        case "deleted":
          return "error: the tenant was deleted already; nothing was done";
        case "database_missing":
          return "error: the tenant's database is not there. Once you are sure it will not come back (no backup to put back, not moved elsewhere), run the command again with --database-missing. Nothing was done";
        case "database_present":
          return "error: --database-missing was given, but the tenant's database is there; nothing was done";
        case "purging":
          return "error: the deletion is being carried out: it can no longer be withdrawn";
        case "completed":
          return "error: the deletion is done: there is nothing to withdraw";
        case "withdrawn":
          return "error: the deletion was withdrawn already";
        case "unreachable":
          return "error: the tenant's database cannot be reached now; try again later. Nothing was done";
        default:
          return "error: the tenant is being created or imported into; try again shortly. Nothing was done";
      }
    },
    tenantNeedsYes:
      "error: starting a deletion asks for a confirmation, and there is no terminal to ask on: pass --yes. Nothing was done",
    tenantExportFirst:
      "During the grace period every credential of the tenant is refused, so its data cannot be exported: export it first if it is wanted.",
    tenantAsk: "Start the deletion? [y/N] ",
    tenantAskMissing:
      "Is the database server this tenant's databases were on gone for good? [y/N] ",
    tenantDeclaredMissing: (deletion: string) =>
      `Recorded for deletion ${deletion}: you declare that the database server the tenant's databases were on is gone for good. If a copy of it, or its backups, may still exist, delete the tenant there yourself.`,
    tenantMissingNotTaken: (d: DeletionInProgressText) =>
      `--database-missing was not taken: it is, for a deletion in progress, only while it waits at other_server. This one is ${deletionState(d)}.`,
    tenantNoTenant:
      "Done: the account had no tenant. Its web logins and the account are deleted; there is no deletion number.",
    tenantInProgress: (deletion: string, dueAt: string, graceGiven: boolean) =>
      `A deletion is in progress already: ${deletion}, due at ${dueAt}.${graceGiven ? " The --grace given does not change it: withdraw it and start again for another." : ""}`,
    tenantStarted: (deletion: string, dueAt: string, replaced: string | undefined) =>
      [
        `Started deletion ${deletion}, due at ${dueAt}. Keep this number: it is what the deletion is asked about and withdrawn by, and once it is done, the only way to its receipt.`,
        ...(replaced === undefined
          ? []
          : [
              `It replaces deletion ${replaced}, which was waiting to be confirmed (recorded as withdrawn).`,
            ]),
        "Until it is due, the tenant's credentials and logins are refused; withdraw it with saveslot server tenant delete --cancel <deletion>.",
      ].join("\n"),
    tenantCarriedOut: (
      deletion: string,
      done: {
        readonly residue: DeletionResidueText;
        readonly declared?: "gone" | "moved";
        readonly noMeta?: boolean;
        readonly prior?: "creating" | "active";
      },
    ) =>
      [
        done.residue === "not_run"
          ? `Deletion ${deletion} is done: ${DECLARED_GONE}`
          : `Deletion ${deletion} is done.`,
        ...(typeof done.residue === "string"
          ? []
          : [
              `The instance's clean-up of its write-ahead log was not done (missing: ${done.residue.join(", ")}): the tenant stays in the instance's write-ahead log until the server recycles its old segments.`,
            ]),
        ...databasesOf(done),
      ].join(" "),
    tenantLeftToServers: (deletion: string) =>
      `Deletion ${deletion} is being carried out; the running servers finish what is left (see --status).`,
    tenantNotInUse: (deletion: string) =>
      `Nothing was looked at or dropped for deletion ${deletion}: SAVESLOT_CELL_DATABASE_URL here leads to another database server than the one the servers were last started on. Run the command with the servers' own settings, or, if the address is new, stop and start the servers on it first; they then finish what is left.`,
    tenantWithdrawn: (deletion: string, tenant: string) =>
      `Withdrew deletion ${deletion}: tenant ${tenant} is as it was before the deletion started.`,
    tenantWithdrawalPending: (deletion: string, tenant: string) =>
      `Recorded the withdrawal of deletion ${deletion} of tenant ${tenant}: it will not be carried out. The tenant's database cannot be reached now, so its freeze is cleared once it can; the servers do that themselves.`,
    tenantPreviewNoTenant:
      "The account has no tenant: starting the deletion deletes its web logins and the account at once, with no grace period.",
    tenantPreview: (p: Extract<DeletionPreviewText, { kind: "tenant" }>) =>
      [
        `Tenant ${p.tenant}`,
        ...(p.inProgress === undefined
          ? [`Due at: ${p.dueAt}`]
          : [`A deletion is in progress: ${p.inProgress.deletion}, due at ${p.inProgress.dueAt}`]),
        p.database === "present"
          ? `Slots: ${p.slots ?? "?"}; storage: ${p.bytes ?? "?"} bytes; connections: ${p.connections ?? "?"}`
          : p.database === "missing"
            ? "Its database is not there: the slots and the storage cannot be given."
            : "Its database cannot be reached now: the slots and the storage cannot be given.",
        `Privacy deletions falling due in the grace period (carried out at once after a withdrawal): ${p.privacyDeletions}`,
        `Whole-slot deletions falling due in the grace period (carried out at once after a withdrawal): ${p.slotDeletions}`,
        ...(p.inProgress?.declarable === true
          ? []
          : ["Export first if the data is wanted: it cannot be exported in the grace period."]),
        "Not deleted: copies outside SaveSlot (files the user exported, connectors and other systems, the account system's own records, your backups). Copies in backups go when the backups' retention period ends.",
      ].join("\n"),
    tenantNoDeletions: "No tenant is being deleted.",
    tenantListed: (d: DeletionInProgressText) =>
      `${d.deletion}  ${d.tenant}  ${deletionState(d)}  started ${d.startedAt}  due ${d.dueAt}`,
    tenantStatus: (s: DeletionStatusText): string => {
      switch (s.state) {
        case "completed":
          return [
            `Deletion ${s.deletion} of tenant ${s.tenant}: done`,
            `Started: ${s.startedAt}; completed: ${s.completedAt}`,
            ...databasesOf(s),
            s.residue === "not_run"
              ? `Declared: ${DECLARED_GONE}`
              : s.residue === "done"
                ? "SaveSlot's storage no longer holds the tenant; the instance's clean-up was run (checkpoints and a switch to a new write-ahead log segment). Segments a replication slot, wal_keep_size or archiving keeps still hold the tenant until they let them go."
                : `SaveSlot's storage no longer holds the tenant; the instance's write-ahead log was not cleaned up (missing: ${s.residue.join(", ")}) and holds it until the server recycles its old segments.`,
            "Rows deleted from the control database stay in its free pages, write-ahead log and backups until those are cleaned up or expire; deleted files stay in the file system's free blocks; backups hold copies until their retention period ends.",
          ].join("\n");
        case "withdrawn":
          return `Deletion ${s.deletion} of tenant ${s.tenant}: withdrawn at ${s.withdrawnAt}`;
        default:
          return [
            `Deletion ${s.deletion} of tenant ${s.tenant}: ${deletionState(s)}`,
            `Started: ${s.startedAt}; due: ${s.dueAt}`,
          ].join("\n");
      }
    },
    initAccountNotMade:
      "the handle key file and the control database's tables are in place, the account was not made: run saveslot server init --user again",
    passwordsDiffer: (after: string) => `error: the two entries differed each time; ${after}`,
    passwordInterrupted: (after: string) => `Interrupted at the password prompt; ${after}`,
    accountRefused: (
      code: "bad_name" | "bad_password" | "name_taken" | "unknown_user" | string,
      name: string,
      after: string,
    ) =>
      `error: ${
        {
          bad_name: `the name ${JSON.stringify(name)} is not one an account can have: letters a-z, digits, ".", "_", "-", a letter or digit first, 64 at most`,
          bad_password: "the password is not one an account can have: 8 to 1024 characters",
          name_taken: `an account named ${JSON.stringify(name)} is there already`,
          unknown_user: `there is no account named ${JSON.stringify(name)}`,
          tenant_deleting: `the tenant of the account ${JSON.stringify(name)} is being deleted: withdraw the deletion first (saveslot server tenant delete --cancel <deletion>)`,
        }[code] ?? "the account operation was refused"
      }; ${after}`,
    userAdded: (name: string, tenant: string) => `Added the account ${name} · tenant ${tenant}`,
    userNone: "There are no local accounts; add one with saveslot server user add <name>",
    userNoTenant: "(no tenant: run saveslot server user add again)",
    userDisabled: (name: string, ended: EndedSessions) =>
      `Disabled the account ${name}: ${disabledSays(ended)}`,
    userEnabled: (name: string) => `Enabled the account ${name}: ${ENABLED_SAYS}`,
    passwordChanged: (name: string) =>
      `Changed the password of ${name}: its web logins and user sessions have ended; its connections are not affected`,
    initFirstUser: (name: string, tenant: string) =>
      `Made the first account, ${name} · tenant ${tenant}`,
    initAccountsExist: "There are local accounts already: no first account made",
    initAccountFinished: (name: string, tenant: string) =>
      `Finished the account ${name}, which an earlier run left without its tenant · tenant ${tenant}`,
    initNoUser: "No account made: add one with saveslot server user add <name>",
    startRefused: (set: keyof typeof TABLES, reason: "not_initialized" | "format") =>
      `error: the control database's ${TABLES[set]} tables ${
        reason === "format"
          ? "are of a format this SaveSlot does not know, most likely written by a later SaveSlot. Run that version or a later one on this database, not this one. Nothing was changed"
          : "are not there; run saveslot server init first"
      }`,
    listening: (host: string, port: number) =>
      `The SaveSlot server listens on ${host.includes(":") ? `[${host}]` : host}:${port}`,
    stoppedCleanly: "The SaveSlot server has stopped",
    identityRefused: (what: string) => `error: the external login's settings: ${what}`,
    knownAppsRefused: (what: string) => `error: SAVESLOT_KNOWN_APPS: ${what}`,
    linkedKeyRefused: (what: string) => `error: SAVESLOT_LINKED_PROVIDER_KEY_FILE: ${what}`,
    alreadyRunning:
      "error: the server lock on this control database is held alone (a restore, an upgrade of the control database, or another server starting) and was not released within 30 seconds; try again once it is done",
    configProblem: (p: ServerConfigProblem) =>
      p.kind === "missing"
        ? `error: ${p.variable} is not set`
        : `error: ${p.variable} is not valid: ${p.what}`,
    keyFileProblem: (code: HandleKeyFileError["code"]) =>
      `error: the file SAVESLOT_HANDLE_KEY_FILE names ${
        {
          missing: "is not there",
          not_a_file: "is not a file",
          open_to_others: "is open to others; take every permission from others (chmod o= on it)",
          unreadable:
            "cannot be read: give this process's user read permission, and check the path (a loop of links, a name too long, a part that is not a directory)",
          corrupt: "is not a handle key file",
        }[code]
      }`,
    keyFileNoDirectory:
      "error: the directory of SAVESLOT_HANDLE_KEY_FILE is not there; make it, then run saveslot server init again",
    keyFileMade:
      "Made the handle key file (SAVESLOT_HANDLE_KEY_FILE, 0600): keep it, and back it up",
    keyFileKept: "The handle key file (SAVESLOT_HANDLE_KEY_FILE) is there already; left as it is",
    controlUnreachable:
      "error: the control database (SAVESLOT_CONTROL_DATABASE_URL) could not be reached",
    controlLost:
      "error: the connection to the control database (SAVESLOT_CONTROL_DATABASE_URL) went away, and the server lock with it; the server has stopped (start it again)",
    controlReady: "The control database's tables are in place",
    /** One step of an upgrade, under its group's line: what it counted, named as its log line names it. */
    controlUpgradeStep: (step: string, counts?: Readonly<Record<string, number>>) =>
      counts === undefined || Object.keys(counts).length === 0
        ? `  ${step}`
        : `  ${step}: ${Object.entries(counts)
            .map(([k, v]) => `${k} ${v}`)
            .join(", ")}`,
    controlUpgraded: (tables: keyof typeof TABLES, from: number, to: number) =>
      `Upgraded the control database's ${TABLES[tables]} tables from format ${from} to ${to}`,
    controlUpgradeNeedsAlone: (tables: keyof typeof TABLES) =>
      `error: the control database's ${TABLES[tables]} tables are of an older format, upgraded only by a process that has the server lock alone, and this one did not: ${NOT_ALONE} With no other server running, try again; with other servers running, stop every server, then run saveslot server start or saveslot server init. Nothing was changed`,
    controlUpgradeFailed: (
      tables: keyof typeof TABLES,
      step: string,
      sqlState: string | undefined,
    ) =>
      `error: step ${step} of the upgrade of the control database's ${TABLES[tables]} tables failed${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}; they are left at the format of their last step done, the tables after them as they were, and the next start goes on from there`,
    cellUnreachable:
      "error: the database server of SAVESLOT_CELL_DATABASE_URL could not be reached to tell which it is",
    cellIdentityRefused: (sqlState: string | undefined) =>
      `error: the database server of SAVESLOT_CELL_DATABASE_URL refused to tell which it is${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}: it was asked pg_control_system() on its maintenance database; check what the role may run there`,
    configDiffers: (differences: readonly FingerprintDifference[]) =>
      `error: this server's settings differ from the ones recorded for this deployment: ${differences
        .map((d) =>
          d.ways === undefined
            ? FINGERPRINT_SETTING[d.item]
            : `${FINGERPRINT_SETTING.cell} (told apart by ${d.ways.here} here, by ${d.ways.recorded} for the others: give this server's database role what the others' has, or the same)`,
        )
        .join(
          "; ",
        )}. They are recorded only by a process that has the server lock alone, and this one did not: ${NOT_ALONE} With no other server running, try again; with other servers running, settings every server must share are changed with every server stopped. Nothing was changed`,
    configNotRecorded: `error: the settings every server must share are not recorded in this control database, and they are recorded only by a process that has the server lock alone, which this one did not: ${NOT_ALONE} With no other server running, try again; with other servers running, stop every server, then start them again. Nothing was changed`,
    restoreTakesTenant:
      "saveslot server restore takes one of --tenant <tenant> and --user <name>, once",
    restoreUserExternal:
      "error: the external login manages the accounts (SAVESLOT_IDENTITY_* are set), so there are no account names here: name the tenant with --tenant <tenant>. Nothing was done",
    restoreNoAccount: (name: string) =>
      `error: there is no account named ${JSON.stringify(name)} (saveslot server user list gives them); nothing was done`,
    restoreAccountTenantNotMade: (name: string) =>
      `error: the tenant of the account ${JSON.stringify(name)} is not made yet: there is nothing to restore. To finish it, run saveslot server user add ${name} again (it sets the password anew); nothing was done`,
    restoringAccount: (name: string, tenant: string) =>
      `The account ${JSON.stringify(name)}'s tenant is ${tenant}`,
    restoreServerRunning:
      "error: a SaveSlot server is running on this control database; stop it first, then run saveslot server restore again. Nothing was done",
    restoreControlNotReady:
      "error: the control database has no tables of this SaveSlot, or tables of a format it does not know; nothing was done",
    /** SAVESLOT_WEB=on, and this build carries no viewer (13-web-viewer/01-origins §2). */
    webFilesMissing: (dir: string) =>
      `error: SAVESLOT_WEB is on, but the web viewer's files are not in ${dir}: this build of SaveSlot does not carry the viewer. Turn SAVESLOT_WEB off, or use a release that carries it. Nothing was changed`,
    /** A group of the control database's tables this saveslot does not know (02-architecture §8). */
    unknownTableGroup: (group: string, since: string | undefined) =>
      `error: the control database has the ${JSON.stringify(group)} tables, which this SaveSlot does not know: a later SaveSlot made them${since !== undefined ? ` (saveslot ${since} or later)` : ""}. Run that version or a later one on this database. Nothing was changed`,
    controlTablesOld: (tables: keyof typeof TABLES) =>
      `error: the control database's ${TABLES[tables]} tables are of an older format: run saveslot server start or saveslot server init first, with no other server running, which upgrade them. Nothing was done`,
    /** A tenant's creation that waited past its turn (02-architecture §7 «Connection»). */
    creatingBusy:
      "error: another tenant was being created by this process, and this one waited too long for its turn. Nothing more was done; run the command again in a moment: it finishes what was begun.",
    /** A tenant's storage format upgrade failed (02-architecture §8): never the database's message. */
    upgradeFailed: (step: string | undefined, sqlState: string | undefined) =>
      `error: upgrading a tenant's storage format failed${step !== undefined ? ` at step ${step}` : ""}${sqlState !== undefined ? ` (SQLSTATE ${sqlState})` : ""}, and the command stopped there. That step was undone; the steps before it stay done. The database's own message is not shown, since it may quote what the store holds; its SQLSTATE says what went wrong (53100: the disk is full). Deal with that, then run the command again: the upgrade goes on from that step. Without a SQLSTATE, the step failed in SaveSlot itself: this version cannot upgrade the store; report it.`,
    restoreTenantRefused: (
      code:
        | "unknown_tenant"
        | "tenant_not_active"
        | "database_locale"
        | "tenant_deleted"
        | "tenant_deleting",
      database?: string,
      owner?: string,
      restoreBegun = false,
    ) =>
      code === "unknown_tenant"
        ? "error: the tenant directory has no such tenant; nothing was done"
        : code === "tenant_deleted"
          ? "error: the tenant was deleted: a backup put back does not bring it back; nothing was done"
          : code === "tenant_deleting"
            ? "error: the tenant is being deleted (in its grace period or being carried out): it is not restored; nothing was done"
            : code === "tenant_not_active"
              ? "error: the tenant's creation has not finished: there is nothing to restore; nothing was done"
              : `error: the tenant's database ${database ?? ""} is not UTF8 with the builtin locale ${BUILTIN_LOCALE}, which SaveSlot makes a tenant's database with${restoreBegun ? `. ${RESTORE_BEGUN}` : "; nothing was done"}. Drop it, make it again as SaveSlot does and ${restoreBegun ? `${SAME_BACKUP}, not another one, into it` : "put the backup back into it"}: CREATE DATABASE "${database ?? "<database>"}" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE '${BUILTIN_LOCALE}' LOCALE 'C' OWNER "${owner ?? "<role>"}"; or let pg_restore --create make it as the backup has it. Then run this command again`,
    restoreFlowRefusedBase: (
      code: RestoreErrorCode,
      deletions: readonly string[],
      kind: string | undefined,
      beforeWriting: boolean,
      search?: { readonly tried: number; readonly bound: boolean; readonly limit: number },
    ) =>
      ({
        deletion_again_not_implemented:
          search?.bound === true
            ? `error: putting back what the deletion registry has for ${deletions.join(", ")}, the restore reached its bound on the orders it tries: it tried ${search.tried} orders besides the registry's (bound: ${search.limit} for a group of steps) and found none it can carry out on the restored database (refused as ${kind ?? "not implemented"}). There may be one it did not try: this does not say that the backup is damaged. ${restoreOtherBackup(beforeWriting)}`
            : `error: deleting again, withdrawing again, or carrying out again what the deletion registry has for ${deletions.join(", ")} is a case this SaveSlot cannot carry out on the restored database yet (${kind ?? "not implemented"}). ${restoreOtherBackup(beforeWriting)}`,
        registry_log_impossible: `error: the deletion registry and the restored database disagree on these deletions in a way normal running cannot leave: ${deletions.join(", ")}. ${beforeWriting ? "Nothing was changed and the tenant does not serve; report it" : `${RESTORE_BEGUN}. ${RESTORE_AGAIN}`}`,
        positions_not_cleared:
          search?.bound === true
            ? `error: the restore tried orders of the deletions' steps, but not all of them, and found none it can carry out that leaves none of the content of ${deletions.join(", ")}, which the deletion registry has as carried out. There may be one it did not try: this does not say that the backup is damaged. ${restoreOtherBackup(beforeWriting)}`
            : `error: content of these deletions, which the deletion registry has as carried out, is in the restored database: ${deletions.join(", ")}. ${beforeWriting ? POSITIONS_WAY_ON : `${RESTORE_BEGUN}. ${RESTORE_AGAIN}`}`,
        import_in_progress:
          "error: an import into this tenant is in progress; it must finish first. Nothing was done",
        log_empty: `error: the tenant's database is missing or has no log: put back the backup first. ${beforeWriting ? "Nothing was done" : `${RESTORE_BEGUN}. The way on: ${SAME_BACKUP}, then run this command again`}`,
      })[code],
    /**
     * `restoreFlowRefusedBase`, and where the search on orders stopped at its bound with another
     * refusal than `deletion_again_not_implemented` (whose text says so itself), a sentence saying
     * so, with the orders tried and the bound.
     */
    restoreFlowRefused: (
      code: RestoreErrorCode,
      deletions: readonly string[],
      kind: string | undefined,
      beforeWriting: boolean,
      search?: { readonly tried: number; readonly bound: boolean; readonly limit: number },
    ): string =>
      TEXTS.server.restoreFlowRefusedBase(code, deletions, kind, beforeWriting, search) +
      (search?.bound === true && code !== "deletion_again_not_implemented"
        ? ` The restore's search on the order of the deletions' steps reached its bound: it tried ${search.tried} orders besides the registry's (bound: ${search.limit} for a group of steps).`
        : ""),
    restoreConnectionStateImpossible: (principals: readonly string[], beforeWriting: boolean) =>
      `error: the control database has these connections or members disabled while the restored database has them active, or has a connection with other scopes than the restored database, which normal running cannot leave: ${principals.join(", ")}. ${beforeWriting ? "Nothing was changed. Check that the database put back is a backup of this tenant, and that the control database is the one this tenant was served from; then run this command again" : `${RESTORE_BEGUN}. Check that the control database is the one this tenant was served from. ${RESTORE_AGAIN}`}`,
    restored: (
      tenant: string,
      r: {
        readonly restoreCount: number;
        readonly logEnd: number;
        readonly resumed: boolean;
        readonly reapplied: {
          readonly revoked: readonly { readonly id: string; readonly name: string }[];
          readonly ranges: readonly { readonly id: string; readonly name: string }[];
          readonly members: {
            readonly revoked: readonly { readonly id: string; readonly name: string }[];
            readonly changed: readonly { readonly id: string; readonly name: string }[];
          };
        };

        readonly deletions: {
          readonly confirmed: readonly string[];
          readonly executed: readonly string[];
          readonly cancelled: readonly string[];
          readonly marked: readonly string[];
          readonly corrected: readonly string[];
          /** The whole slots' deletions among them, with what was made up of each (kernel's `SlotReapplied`). */
          readonly slots?: readonly {
            readonly deletion: string;
            readonly slotId: string;
            readonly did: string;
            readonly slotInLog: boolean;
            readonly dueAt?: string;
            readonly alsoExecuted?: readonly string[];
          }[];
          /** Blocks deletions of an earlier version left in the restored database, by kind. */
          readonly left?: { readonly groupKeys: number; readonly decisions: number };
        };
        /** The blocks deletions of earlier versions left in the restored log. */
        readonly leftBlocks: number | "failed";
        /** The clearings of such blocks the restored log has nothing of yet. */
        readonly clearingsAbsent: number | "failed";
        /** The Artifacts that came back, by ID and revision; absent before the restore knew any. */
        readonly artifacts?: {
          readonly cameBack: readonly { readonly id: string; readonly rev: number }[];
          readonly redeleted: number;
          readonly unsettled?: string;
        };
      },
    ) =>
      [
        r.resumed
          ? `Finished the restore of tenant ${tenant} that an earlier run began`
          : `Restored tenant ${tenant}`,
        ...(r.reapplied.revoked.length === 0
          ? []
          : [
              "Revoked again (revoked in the control database, not in the restored database):",
              ...r.reapplied.revoked.map((c) => `  ${c.name} (${c.id})`),
            ]),
        ...(r.reapplied.ranges.length === 0
          ? []
          : [
              "Slot range put back (the control database has another range than the restored database):",
              ...r.reapplied.ranges.map((c) => `  ${c.name} (${c.id})`),
            ]),
        ...(r.reapplied.members.revoked.length === 0
          ? []
          : [
              "Members revoked again (revoked in the control database, not in the restored database):",
              ...r.reapplied.members.revoked.map((m) => `  ${m.name} (${m.id})`),
            ]),
        ...(r.reapplied.members.changed.length === 0
          ? []
          : [
              "Members' scopes or slot range put back (the control database has others than the restored database):",
              ...r.reapplied.members.changed.map((m) => `  ${m.name} (${m.id})`),
            ]),
        ...(r.deletions.confirmed.length === 0
          ? []
          : [
              "Deletions confirmed again (confirmed after the backup was taken):",
              ...r.deletions.confirmed.map((d) => `  ${madeUp(d, r.deletions.slots)}`),
            ]),
        ...(r.deletions.executed.length === 0
          ? []
          : [
              "Deletions carried out again (carried out after the backup was taken):",
              ...r.deletions.executed.map((d) => `  ${madeUp(d, r.deletions.slots)}`),
            ]),
        ...(r.deletions.cancelled.length === 0
          ? []
          : [
              "Deletions withdrawn again (withdrawn after the backup was taken):",
              ...r.deletions.cancelled.map((d) => `  ${madeUp(d, r.deletions.slots)}`),
            ]),
        ...(r.deletions.marked.length === 0
          ? []
          : [
              "Deletions with nothing of theirs in the restored database (recorded as absent at this restore):",
              ...r.deletions.marked.map((d) => `  ${madeUp(d, r.deletions.slots)}`),
            ]),
        ...(r.deletions.corrected.length === 0
          ? []
          : [
              "Deletions the registry was behind on, set as the restored database has them:",
              ...r.deletions.corrected.map((d) => `  ${d}`),
            ]),
        // Numbers and kinds only: the blocks hold what was deleted, or what it can be guessed from.
        // Where the whole log was looked over and has some, the line on that below counts these too.
        ...(r.deletions.left === undefined || (r.leftBlocks !== "failed" && r.leftBlocks > 0)
          ? []
          : [
              "Left in the restored database by deletions an earlier version carried out, which did not clear everything they had to:",
              ...(r.deletions.left.groupKeys === 0
                ? []
                : [
                    `  group keys of derived tables (deleted text itself): ${r.deletions.left.groupKeys}`,
                  ]),
              ...(r.deletions.left.decisions === 0
                ? []
                : [
                    `  hashes of decisions (short deleted content can be guessed from one): ${r.deletions.left.decisions}`,
                  ]),
            ]),
        // Only IDs and revisions: titles are the user's text (12-artifacts/04-lifecycle §2).
        ...(r.artifacts === undefined || r.artifacts.cameBack.length === 0
          ? []
          : [
              "Artifacts that came back with the backup, at the revision each went back to:",
              ...r.artifacts.cameBack.map((a) => `  ${a.id} (revision ${a.rev})`),
            ]),
        ...(r.artifacts === undefined || r.artifacts.redeleted === 0
          ? []
          : [
              `Artifacts deleted after the backup, deleted again by the Artifact deletion register: ${r.artifacts.redeleted}`,
            ]),
        ...(r.artifacts?.unsettled === undefined
          ? []
          : [
              `Its Artifacts' storage could not be opened (${r.artifacts.unsettled}): Artifacts deleted after the backup are deleted again when it can be, before any is served.`,
            ]),
        ...(r.leftBlocks === 0
          ? []
          : r.leftBlocks === "failed"
            ? [
                `Whether content deletions of earlier versions left is in it could not be checked; to check and clear it: saveslot server tenant clear-left --tenant ${tenant}`,
              ]
            : [
                `Content deletions of earlier versions left is in the restored database: ${r.leftBlocks}. To see where and clear it: saveslot server tenant clear-left --tenant ${tenant}`,
              ]),
        ...(r.clearingsAbsent === 0
          ? []
          : r.clearingsAbsent === "failed"
            ? [
                "Whether this backup is from before content that deletions of earlier versions left and a clearing took could not be checked. When a later backup that has it is restored, it is cleared again.",
              ]
            : [
                `Deletions whose left content was cleared, which this backup has nothing of yet: ${r.clearingsAbsent}. When a later backup that has it is restored, it is cleared again.`,
              ]),
        `Its restore count is ${r.restoreCount}; its log ends at seq ${r.logEnd}. The server can be started`,
      ].join("\n"),
  },

  // `saveslot service install` / `uninstall` (06 §3 step 3, §4.1).
  autostartUsage: "saveslot service install | uninstall",
  autostartPlatform:
    "error: the local SaveSlot service runs on macOS and Linux only; there is nothing to install here.",
  autostartInstalled: (file: string, kind: "launchd" | "systemd") =>
    [
      `Installed ${file} (${kind === "launchd" ? "a launchd agent" : "a systemd user service"} of this user).`,
      "The SaveSlot service now starts at login, and again if it fails while running; it was started now unless one runs already.",
      "To remove it: saveslot service uninstall",
    ].join("\n"),
  autostartNotInstalled: (file: string) =>
    `Nothing to remove: ${file} is not there; the SaveSlot service is not started at login.`,
  autostartRemoved: (file: string) =>
    [
      `Removed ${file}. The SaveSlot service no longer starts at login; the one it had started was stopped.`,
      "An MCP host that connects starts it again (mcp.autostart); saveslot start starts it by hand.",
    ].join("\n"),
  autostartFailed: (command: string, code: number | undefined) =>
    `error: ${command} ${code === undefined ? "could not be run" : `ended with exit status ${code}`}; nothing was installed or removed.`,

  // The configuration (`config.toml`): keys, lines and limits, never a value from the file.
  configInvalid: "error: config.toml under the home is not valid; nothing was started.",
  configProblem: (p: ConfigProblem): string => {
    switch (p.kind) {
      case "not_utf8":
        return "  the file is not UTF-8";
      case "not_toml":
        return p.line !== undefined
          ? `  the file is not valid TOML (line ${p.line})`
          : "  the file is not valid TOML";
      case "unknown_key":
        return `  ${p.key}: not a key SaveSlot knows`;
      case "unsupported_key":
        return `  ${p.key}: not supported in this version; remove it to use the default`;
      case "not_integer":
        return `  ${p.key}: must be a whole number, at least ${p.min}`;
      case "out_of_range":
        return `  ${p.key}: must be at least ${p.min} and at most ${p.max}`;
      case "not_boolean":
        return `  ${p.key}: must be true or false`;
    }
  },
  configEntry: (e: ConfigEntry): string =>
    `${e.key} = ${e.value}  (${e.source === "file" ? "config.toml" : "default"}${e.used ? "" : "; not in use in this version"})`,
  configUsage: "saveslot config get [<key>] | saveslot config set <key> <value>",
  configSetRefused: "error: nothing was written:",
  /** `config set` of a key this version does not use (06 §4.2): it cannot be set yet. */
  configSetUnsupported: (key: string) =>
    `  ${key}: not supported in this version, so it cannot be set; the keys config set takes: ${SETTABLE_KEYS}`,
  configSet: (key: string, value: string) => `${key} = ${value}  (written to config.toml)`,
  configCommentsDropped:
    "The comments config.toml had are not kept: SaveSlot writes the file anew.",
  configTakesEffectBridge:
    "It takes effect the next time an MCP host runs saveslot mcp; the service need not restart.",
  configTakesEffectRestart:
    "The SaveSlot service running reads it when it starts: saveslot stop, then saveslot start.",
  configTakesEffectStart: "The SaveSlot service reads it when it starts.",
  doctorMemory: (low: boolean) =>
    low
      ? "low (service.low_memory on: V8's baseline compiler only)"
      : "standard (service.low_memory off)",
  doctorMemoryDiffers: (running: boolean, wanted: boolean) =>
    `the service runs with service.low_memory ${running ? "on" : "off"}; config.toml has it ${wanted ? "on" : "off"}`,
  doctorMemoryFix: "It takes effect at the next start: saveslot stop, then saveslot start.",
  doctorJobMemoryDiffers: (file: string, job: boolean, wanted: boolean) =>
    `${file} starts the service with service.low_memory ${job ? "on" : "off"}; config.toml has it ${wanted ? "on" : "off"}`,
  doctorJobMemoryFix: "Run saveslot service install again to write the job anew.",
  configTakesEffectAutostart:
    "If the service starts at login (saveslot service install), run saveslot service install again for it to apply there.",
  configUnknownKey: (key: string) => `error: ${key} is not a key SaveSlot knows`,

  // `saveslot mcp`: stderr gets event names and reason codes only; the error texts go to the host
  // in JSON-RPC errors. None holds a token, a path, or anything of a request or an answer.
  mcpNoToken:
    "saveslot mcp: no_token: SAVESLOT_TOKEN is not set, or empty; it must be a connection instance token (slt_…). Issue one with saveslot connect.",
  mcpSessionToken:
    "saveslot mcp: session_token: SAVESLOT_TOKEN holds the user session token; the bridge takes a connection instance token (slt_…). Issue one with saveslot connect.",
  mcpMalformedToken:
    "saveslot mcp: malformed_token: SAVESLOT_TOKEN is not of a connection instance token's form (slt_ and 43 characters). Issue one with saveslot connect.",
  mcpEvent: (event: string) => `saveslot mcp: ${event}`,
  mcpVersionMismatch:
    "saveslot mcp: version_mismatch: the running SaveSlot service is another version; restart it (saveslot stop, then saveslot start).",
  /** The call did not reach the service: nothing of it was written. */
  mcpNotDelivered: (autostart: boolean) =>
    `The SaveSlot service is not running; this call did not reach it, and nothing was written. ${
      autostart
        ? "Start it with saveslot start; the host starts it again when it reconnects."
        : "Start it with saveslot start (automatic start is off: mcp.autostart = false)."
    }`,
  /** The connection was cut after the call was sent: whether it took effect is not known. */
  mcpOutcomeUnknown: `The connection to the SaveSlot service was lost after the call was sent: ${UNKNOWN_OUTCOME} Check saveslot status if this repeats.`,
  mcpUnavailable:
    "The SaveSlot service is not available right now (starting or stopping). Try again shortly.",
  /** Upgrading the store's format at its start (02-architecture §8): no timeout, a wait. */
  mcpUpgrading: (step: string | undefined) =>
    `The SaveSlot service is not available right now: it is upgrading its storage format${step !== undefined ? ` (step ${step})` : ""}, which can take minutes on a large store. Try again later; saveslot status shows how far it is.`,
  mcpServiceFailed:
    "The SaveSlot service failed to start. See saveslot status; the service log is in run/saveslot.log under the home.",
  mcpTimedOut: `The SaveSlot service did not answer in time: ${UNKNOWN_OUTCOME}`,
  mcpInternal: "saveslot mcp could not pass on the service's answer.",
  mcpRefused: (code: "unauthenticated" | "insufficient_scope") =>
    code === "unauthenticated"
      ? "unauthenticated: the token is not valid (revoked, or not this SaveSlot's). Issue a new one with saveslot connect and update the host."
      : "insufficient_scope: this connection instance has no scope for that. Issue one with the scope needed with saveslot connect.",
  mcpParseError: "Parse error: the line is not JSON.",
  mcpInvalidRequest: "Invalid Request: a line is a JSON-RPC object or a batch.",
  mcpLineTooLong: "Invalid Request: the line is longer than 1 MiB.",
} as const;
