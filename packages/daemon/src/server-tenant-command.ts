// `saveslot server tenant delete` (docs/zh-CN/spec/06-cli.md §4.1; 02-architecture §9
// «Deleting a whole tenant (server mode)»): a whole tenant's deletion previewed, started, withdrawn and asked
// about, through the service's `TenantDeletions`.
//
// - The object, exactly one, once: `--tenant <ID>`; `--user <name>` (the local accounts); `--subject
//   <account ID> [--issuer <issuer>]` (the external login, the configured issuer by default).
// - `--preview`: what it would do, nothing changed. Without it, the deletion is started: the same
//   preview first, then a question on the terminal (`--yes` in place of it, else exit 8), with the
//   reminder to export first. `--grace <seconds>` (0 to 1814400) in place of
//   `SAVESLOT_TENANT_DELETION_GRACE`; 0 carries it out at once, what is left to the servers' scans.
//   `--database-missing` starts it on a tenant whose database the operator confirmed will not come
//   back.
// - `--cancel <deletion>` withdraws one; `--status <deletion or tenant>` and `--list` (every one not
//   done and not withdrawn) read the control database only. None takes the object or another option.
//
// A start and a withdrawal are each an event line on stderr, by ID only (02-architecture §9 «The
// service log»): what the deployment keeps of it is the one record outside the control database.
//
// The control database's groups of tables are checked first (none upgraded here); then the
// "server is running" lock is taken shared: a restore or an upgrade holding it alone refuses this
// (exit 7). Exit codes (06 §6.2): 2 usage; 4 no such tenant, account or deletion; 5 refused in this
// state, or the tables missing or of another format; 7 out of reach for now; 8 not confirmed.

import { parseArgs } from "node:util";
import {
  controlImportHolders,
  DEFAULT_DELETION_GRACE_S,
  type DeletionPreview,
  type DeletionStatus,
  DeletionStepFailed,
  type DeletionTarget,
  errorKind,
  ServerTenantError,
  sqlStateOf,
  TableFormatError,
  TenantDeletionError,
  type TenantDeletions,
  type TenantId,
  tableFormats,
} from "@fluxvita/saveslot-service";
import {
  type ControlDatabase,
  openControlDatabase,
  outOfReach,
} from "@fluxvita/saveslot-store-postgres";
import { cellBackend, cellDiscarder, cellIdentityOf } from "./run-server.ts";
import { logLine, type ServerRestoreIO } from "./server-command-io.ts";
import { graceSeconds, type ServerConfig } from "./server-config.ts";
import { cellDeletions } from "./server-deletions.ts";
import { releaseSharedServerLock, tryShareServerLock } from "./server-lock.ts";
import { openControllingTerminal } from "./server-password.ts";
import { refuseFormats, sayFormatRefused } from "./server-table-formats.ts";
import { TEXTS } from "./texts.ts";

/** What `server tenant delete` is asked. */
export type TenantDeleteTarget =
  | {
      readonly op: "preview" | "start";
      readonly object:
        | { readonly tenant: string }
        | { readonly user: string }
        | { readonly subject: string; readonly issuer?: string };
      readonly yes: boolean;
      readonly graceS?: number;
      readonly databaseMissing: boolean;
    }
  | { readonly op: "cancel"; readonly deletion: string }
  | { readonly op: "status"; readonly of: string }
  | { readonly op: "list" };

/** The request, from `tenant`'s arguments; a number is the exit code of a usage error. */
export function tenantTarget(
  rest: readonly string[],
  io: Pick<ServerRestoreIO, "err">,
): TenantDeleteTarget | number {
  const usage = () => {
    io.err(TEXTS.usage(TEXTS.server.tenantUsage));
    return 2;
  };
  const [sub, ...args] = rest;
  if (sub !== "delete") return usage();
  let values: Record<string, (string | boolean)[] | undefined>;
  try {
    ({ values } = parseArgs({
      args,
      // Collected, so that one given twice is refused rather than the last one taken (06 §6.2).
      options: {
        tenant: { type: "string", multiple: true },
        user: { type: "string", multiple: true },
        subject: { type: "string", multiple: true },
        issuer: { type: "string", multiple: true },
        preview: { type: "boolean", multiple: true },
        yes: { type: "boolean", multiple: true },
        grace: { type: "string", multiple: true },
        "database-missing": { type: "boolean", multiple: true },
        cancel: { type: "string", multiple: true },
        status: { type: "string", multiple: true },
        list: { type: "boolean", multiple: true },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (e) {
    io.err(TEXTS.usage((e as Error).message));
    return 2;
  }
  const list = (k: string) => (values[k] ?? []) as (string | boolean)[];
  const given = Object.keys(values).filter((k) => list(k).length > 0);
  const once = (k: string) => list(k).length <= 1 && list(k)[0] !== "";
  if (!given.every(once)) return usage();
  for (const op of ["cancel", "status"] as const) {
    if (list(op).length === 0) continue;
    if (given.length !== 1) return usage();
    const v = list(op)[0] as string;
    return op === "cancel" ? { op, deletion: v } : { op, of: v };
  }
  if (list("list").length > 0) return given.length === 1 ? { op: "list" } : usage();
  const objects = ["tenant", "user", "subject"].filter((k) => list(k).length > 0);
  if (objects.length !== 1) return usage();
  if (list("issuer").length > 0 && objects[0] !== "subject") return usage();
  const preview = list("preview").length > 0;
  // Starting only: --yes, --database-missing; --grace for both (the preview's due time).
  if (preview && (list("yes").length > 0 || list("database-missing").length > 0)) return usage();
  let graceS: number | undefined;
  if (list("grace").length > 0) {
    try {
      graceS = graceSeconds(list("grace")[0] as string);
    } catch {
      return usage();
    }
  }
  const object =
    objects[0] === "tenant"
      ? { tenant: list("tenant")[0] as string }
      : objects[0] === "user"
        ? { user: list("user")[0] as string }
        : {
            subject: list("subject")[0] as string,
            ...(list("issuer").length > 0 ? { issuer: list("issuer")[0] as string } : {}),
          };
  return {
    op: preview ? "preview" : "start",
    object,
    yes: list("yes").length > 0,
    ...(graceS === undefined ? {} : { graceS }),
    databaseMissing: list("database-missing").length > 0,
  };
}

/** Runs `saveslot server tenant delete …` as `target` asks; resolves with the exit code. */
export async function serverTenant(
  config: ServerConfig,
  target: TenantDeleteTarget,
  io: ServerRestoreIO,
): Promise<number> {
  // The accounts' kind: refused before anything is opened, as `server user` does.
  if ("object" in target) {
    if ("user" in target.object && config.identity !== undefined) {
      io.err(TEXTS.server.tenantUserExternal);
      return 5;
    }
    if ("subject" in target.object && config.identity === undefined) {
      io.err(TEXTS.usage(TEXTS.server.userSubjectLocal));
      return 2;
    }
  }
  const openControl = io.openControl ?? ((at) => openControlDatabase(at.cell, at.database));
  let db: ControlDatabase;
  try {
    db = await openControl(config.control);
  } catch {
    io.err(TEXTS.server.controlUnreachable);
    return 7;
  }
  try {
    const formats = tableFormats(io.tableFormats);
    const refused = await refuseFormats(db, formats, io);
    if (refused !== undefined) return refused;
    if (!(await tryShareServerLock(db))) {
      io.err(TEXTS.server.tenantLockHeld);
      return 7;
    }
    try {
      const backend = io.backend ?? cellBackend(config, logLine(io), io.formatUpgrade);
      const deletions = cellDeletions({
        config,
        db,
        holders: controlImportHolders({ db, open: () => openControl(config.control) }),
        backend,
        external: config.identity !== undefined,
        discardDatabase: cellDiscarder(config),
        cellIdentity: () => cellIdentityOf(backend, config),
      });
      return await run(config, deletions, target, io);
    } catch (e) {
      if (e instanceof TableFormatError) return sayFormatRefused(e, io);
      if (e instanceof TenantDeletionError) {
        io.err(TEXTS.server.tenantDeleteRefused(e.code, e.why));
        return e.code === "not_found" ? 4 : e.code === "refused" ? 5 : 7;
      }
      if (e instanceof ServerTenantError) {
        io.err(TEXTS.server.tenantDeleteRefused("unavailable", "busy"));
        return 7;
      }
      if (outOfReach(e)) {
        io.err(TEXTS.server.controlUnreachable);
        return 7;
      }
      throw e;
    } finally {
      await releaseSharedServerLock(db).catch(() => {});
    }
  } finally {
    await db.close();
  }
}

async function run(
  config: ServerConfig,
  deletions: TenantDeletions,
  target: TenantDeleteTarget,
  io: ServerRestoreIO,
): Promise<number> {
  const warn = logLine(io);
  if (target.op === "status") {
    io.out(statusText(await deletions.status(target.of)));
    return 0;
  }
  if (target.op === "list") {
    const all = await deletions.list();
    if (all.length === 0) io.out(TEXTS.server.tenantNoDeletions);
    for (const d of all) io.out(TEXTS.server.tenantListed(d));
    return 0;
  }
  if (target.op === "cancel") {
    const r = await deletions.withdraw(target.deletion);
    warn("tenant_deletion_withdrawn", { tenant: r.tenant, deletion: r.deletion });
    io.out(
      r.kind === "withdrawn"
        ? TEXTS.server.tenantWithdrawn(r.deletion, r.tenant)
        : TEXTS.server.tenantWithdrawalPending(r.deletion, r.tenant),
    );
    return 0;
  }
  const object: DeletionTarget =
    "subject" in target.object
      ? {
          subject: target.object.subject,
          issuer: target.object.issuer ?? (config.identity?.issuer as string),
        }
      : "user" in target.object
        ? { user: target.object.user }
        : { tenant: target.object.tenant as TenantId };
  const graceS = target.graceS ?? config.deletionGraceSeconds ?? DEFAULT_DELETION_GRACE_S;
  const preview = await deletions.preview(object, { graceS });
  io.out(previewText(preview));
  if (target.op === "preview") return 0;
  if (!target.yes) {
    const terminal = (io.terminal ?? openControllingTerminal)();
    if (terminal === undefined) {
      io.err(TEXTS.server.tenantNeedsYes);
      return 8;
    }
    let answer: string;
    try {
      const declares =
        target.databaseMissing &&
        preview.kind === "tenant" &&
        preview.inProgress?.declarable === true;
      if (!declares) io.out(TEXTS.server.tenantExportFirst);
      answer = await terminal.readHidden(
        declares ? TEXTS.server.tenantAskMissing : TEXTS.server.tenantAsk,
      );
    } catch {
      return 130;
    } finally {
      terminal.close();
    }
    if (!/^y(es)?$/i.test(answer.trim())) {
      io.err(TEXTS.server.nothingDone);
      return 8;
    }
  }
  const r = await deletions.start(object, {
    graceS,
    ...(target.databaseMissing ? { databaseMissing: true } : {}),
  });
  if (r.kind === "no_tenant") {
    io.out(TEXTS.server.tenantNoTenant);
    return 0;
  }
  if (r.kind === "in_progress") {
    io.out(TEXTS.server.tenantInProgress(r.deletion, r.dueAt, target.graceS !== undefined));
    if (target.databaseMissing) {
      const s = await deletions.status(r.deletion);
      if (s.state === "deleting" || s.state === "purging")
        io.out(TEXTS.server.tenantMissingNotTaken(s));
    }
    return 0;
  }
  if (r.kind === "declared") {
    warn("tenant_deletion_declared_missing", { tenant: r.tenant, deletion: r.deletion });
    io.out(TEXTS.server.tenantDeclaredMissing(r.deletion));
  } else {
    warn("tenant_deletion_started", { tenant: r.tenant, deletion: r.deletion });
    io.out(TEXTS.server.tenantStarted(r.deletion, r.dueAt, r.replaced));
  }
  // A grace of 0, or one that waited for this word: carried out now, as far as it goes; what is
  // left, the servers' scans do.
  if (graceS === 0 || r.kind === "declared") {
    // An unexpected error too is left to them: named by its step and kind, never by its text.
    const done = await deletions.carryOut(r.tenant).catch((e: unknown) => {
      if (!(e instanceof DeletionStepFailed)) {
        if (outOfReach(e)) return "retry" as const;
        throw e;
      }
      const sqlState = sqlStateOf(e.cause);
      warn("tenant_deletion_failed", {
        tenant: r.tenant,
        deletion: r.deletion,
        step: e.step,
        error: errorKind(e.cause),
        ...(sqlState === undefined ? {} : { sql_state: sqlState }),
      });
      return "retry" as const;
    });
    io.out(
      typeof done === "object"
        ? TEXTS.server.tenantCarriedOut(r.deletion, done.residue, done.declared)
        : done === "not_in_use"
          ? TEXTS.server.tenantNotInUse(r.deletion)
          : TEXTS.server.tenantLeftToServers(r.deletion),
    );
  }
  return 0;
}

function previewText(p: DeletionPreview): string {
  if (p.kind === "no_tenant") return TEXTS.server.tenantPreviewNoTenant;
  return TEXTS.server.tenantPreview(p);
}

function statusText(s: DeletionStatus): string {
  return TEXTS.server.tenantStatus(s);
}
