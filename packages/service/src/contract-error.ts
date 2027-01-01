// The errors the service layer returns to a surface (docs/zh-CN/spec/04-contract.md §16;
// 04-contract-types.md §9): a contract error code with its detail. Errors from the kernel's
// entries (write, read, ops) carry the code and detail already and pass through. Two are changed:
//
// - `internal` with `reason: "not_implemented"`: a path the kernel stops on in this version (a
//   hole to fill in this phase, not a parameter of a later one) is `not_in_this_version`, the reason
//   kept; each is reported through `warn` (no request content) so evaluations can count them.
// - any other `internal`, and anything that is no contract error: `internal` with an `incident`
//   (a random reference for the logs), the kernel's message and detail kept out of the response.

import { randomBytes } from "node:crypto";
import { ERROR_CODES, type ErrorCode, type ErrorReason } from "@fluxvita/saveslot-contract";
import {
  AnchorStoreError,
  type KERNEL_OUTER_ERROR_REASONS,
  LinkedResolutionMalformed,
  ReadNotRecorded,
  type Uncancelled,
  uncancelledText,
} from "@fluxvita/saveslot-kernel";
import { AppStorageMoved } from "./app-storage.ts";
import { loggedName } from "./logged-errors.ts";

// The outer codes the kernel raises are the contract's, with the contract's reasons, but for
// `internal`: its reasons (`not_implemented`, `inconsistent`) are the kernel's own, and are never
// passed on (see `contractError`). Checked at compile time: a reason the kernel gives that the
// contract does not list makes `true` below unassignable.
type KernelOuter = typeof KERNEL_OUTER_ERROR_REASONS;
const kernelOuterIsTheContracts: {
  readonly [C in Exclude<keyof KernelOuter, "internal">]: C extends ErrorCode
    ? KernelOuter[C][number] extends ErrorReason<C>
      ? true
      : false
    : false;
} = {
  not_in_this_version: true,
  handle_expired: true,
  insufficient_scope: true,
  unavailable: true,
};
void kernelOuterIsTheContracts;

export type { ErrorCode };

const KNOWN: ReadonlySet<string> = new Set(ERROR_CODES);

/** An error as the contract gives it: a code and its detail (no stack, no internal message). */
export class ContractError<C extends ErrorCode = ErrorCode> extends Error {
  override readonly name = "ContractError";
  readonly code: C;
  readonly detail: { readonly reason?: ErrorReason<C> } & Readonly<Record<string, unknown>>;
  constructor(
    code: C,
    message: string,
    detail: { readonly reason?: ErrorReason<C> } & Record<string, unknown> = {},
  ) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

/**
 * What a kernel error looks like: the kernel's entries throw errors of their own classes (write,
 * read, ops, schema draft, …), each with a contract code and its detail. Recognized by having a
 * contract code, not by class: a system error's code (`ENOENT`, a store's `store_locked`) is none.
 */
interface KernelError {
  readonly name: string;
  readonly code: string;
  readonly message: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}

const isKernelError = (e: unknown): e is KernelError =>
  e instanceof Error &&
  typeof (e as { code?: unknown }).code === "string" &&
  KNOWN.has((e as unknown as { code: string }).code);

/** The contract's parameter names that appear in error paths: structure, not content. */
const STRUCTURE = new Set([
  "ops",
  "table",
  "row",
  "entity",
  "entity_key",
  "external_key",
  "set",
  "valid_from",
  "valid_to",
  "ver",
  "sv",
  "evidence",
  "intent",
  "revert",
  "undo",
  "include_later",
  "premises",
  "acknowledge",
  "id",
  "decision",
  "item_ver",
  "candidate",
  "note",
  "document",
  "tables",
  "slot",
  "limit",
  "cursor",
  "task",
  "idempotency_key",
  "mode",
  "level",
  "draft",
  "since",
  "until",
  "as_of",
  "valid_at",
  "during",
  "where",
  "fields",
  "order",
  "name",
  "scopes",
  "slots",
]);

/** A parameter path with every segment but indexes and contract parameter names as `*`. */
export const structuralPath = (path: string): string =>
  path
    .split("/")
    .map((s) => (/^\d+$/.test(s) || STRUCTURE.has(s) ? s : "*"))
    .join("/");

/**
 * A tenant store's connection gone under a use (02-architecture §7 «Connection»), by the store's code: the
 * error itself, or the one it was raised over. `connection_lost`: the transaction certainly did
 * not commit; `commit_unknown`: its COMMIT was sent and no answer came, so it may have.
 */
export function lostConnectionOf(e: unknown): "connection_lost" | "commit_unknown" | undefined {
  for (const x of [e, e instanceof Error ? e.cause : undefined]) {
    const code = (x as { code?: unknown } | null | undefined)?.code;
    if (code === "connection_lost" || code === "commit_unknown") return code;
  }
  return undefined;
}

/**
 * A tenant's storage refusing this process (02-architecture §7 «Processes, the single writer, serial writes»), by the
 * store's code: `format_too_new`, the storage of a newer format than this version knows (another
 * version upgraded it), the error itself or the one a read's record failed over; `tenant_sealed`,
 * a write refused while an import is in progress.
 */
export function storageRefusal(e: unknown): "format_too_new" | "tenant_sealed" | undefined {
  const code = (e as { code?: unknown } | null | undefined)?.code;
  // The anchor holding a deletion entry a newer release wrote (02-architecture §8): refused as a
  // store of a newer format is, by this older process.
  if (e instanceof AnchorStoreError && code === "too_new") return "format_too_new";
  if (e instanceof Error && (code === "format_too_new" || code === "tenant_sealed")) return code;
  if (e instanceof ReadNotRecorded) {
    const cause = e.cause;
    if (cause instanceof Error && (cause as { code?: unknown }).code === "format_too_new") {
      return "format_too_new";
    }
  }
  return undefined;
}

/** A tenant's connection gone, raised over the store's error with the tenant it was met on. */
export class LostConnectionOf extends Error {
  override readonly name = "LostConnectionOf";
  readonly tenant: string;
  constructor(tenant: string, cause: unknown) {
    super("the tenant's connection was gone", { cause });
    this.tenant = tenant;
  }
}

/**
 * The SQLSTATE an error or one of its causes carries (a store's error raised over by the kernel's),
 * the outermost first.
 */
export function sqlStateIn(e: unknown): string | undefined {
  let at: unknown = e;
  for (let depth = 0; depth < 8 && at !== null && typeof at === "object"; depth++) {
    const s = (at as { sqlState?: unknown }).sqlState;
    if (typeof s === "string") return s;
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}

/** A table not there (42P01). */
const TABLE_GONE = "42P01";

/**
 * A slot's physical table, as `slot.removed` drops it: a base table (`t_<id>_v<sv>`), its version
 * table (`…__ver`), a derived table (`d_<id>_v<sv>`). The names are the kernel's, never a caller's.
 * Found anywhere in a message, not glued to more of an identifier on either side.
 */
const SLOT_TABLE =
  /(?<![A-Za-z0-9_$])(t_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8}(?:__ver)?|d_t[1-9][0-9]{0,8}_v[1-9][0-9]{0,8})(?![A-Za-z0-9_$])/;

/** The message of the error in the chain that carries 42P01; undefined when none does. */
function tableGoneMessage(e: unknown): string | undefined {
  let at: unknown = e;
  for (let depth = 0; depth < 8 && at !== null && typeof at === "object"; depth++) {
    if ((at as { sqlState?: unknown }).sqlState === TABLE_GONE) {
      return String((at as { message?: unknown }).message);
    }
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * The relation a "not there" error (42P01) names: a slot's physical table found in its message in
 * whatever language the database reports (lc_messages, which only a superuser may set, the
 * server's choice); else the one an English message names (`relation "<name>" does not exist`).
 * Undefined when it is no such error, or its relation cannot be told: for the log only.
 */
export function missingRelation(e: unknown): string | undefined {
  const message = tableGoneMessage(e);
  if (message === undefined) return undefined;
  return SLOT_TABLE.exec(message)?.[1] ?? /relation "([^"]+)" does not exist/.exec(message)?.[1];
}

/**
 * Whether `e` is a slot's physical table not there: one another process dropped under a read
 * whose snapshot still had the slot (02-architecture §7 «A read that meets a table another connection dropped»). Told by the
 * table's name in the message, whatever its language. Any other table not there is a defect, not
 * this.
 */
export function slotTableGone(e: unknown): boolean {
  const message = tableGoneMessage(e);
  return message !== undefined && SLOT_TABLE.test(message);
}

/** A lock not had within its timeout (55P03): a slot's tables dropped past their wait. */
const LOCK_NOT_AVAILABLE = "55P03";

/**
 * Whether the database ended the transaction for a deadlock with another (40P01): rolled back,
 * nothing changed by it (02-architecture §7 «Dropping a table and a read can deadlock»).
 */
export const deadlocked = (e: unknown): boolean => sqlStateIn(e) === "40P01";

/**
 * A read-only operation that met its tenant's connection gone, a table another process dropped
 * (02-architecture §7 «A read that meets a table another connection dropped») or a deadlock, nothing given yet: the caller's use lends the tenant
 * once more (opened again when its store is no longer usable) and runs it again, once
 * (server-callers.ts).
 */
export class RetryOnLostConnection extends Error {
  override readonly name = "RetryOnLostConnection";
  constructor() {
    super("the tenant's connection was gone; to be run once more on it opened again");
  }
}

/** Seconds a call refused for a storage newer than this server is tried again after (elsewhere). */
const FORMAT_RETRY_AFTER = 1;

/** Seconds a call refused for its tenant's connection gone is tried again after. */
const LOST_RETRY_AFTER = 1;

/** A new incident reference: random, no user content. */
export const newIncident = (): string => `inc_${randomBytes(8).toString("hex")}`;

/** Seconds a read refused for its record not written is tried again after. */
const READ_RETRY_AFTER = 1;

/**
 * The contract error of anything an operation threw. `warn` hears of every path not implemented
 * (by its reason) and every internal error (by its incident and the error's own name and code,
 * never its message or detail, which may echo request content).
 */
export function contractError(
  e: unknown,
  warn: (event: string, fields: Readonly<Record<string, string>>) => void,
  o: { readonly tenant?: string } = {},
): ContractError {
  if (e instanceof ContractError) return e;
  const c = mapped(e, warn, o);
  const u = (e as { uncancelled?: Uncancelled } | undefined)?.uncancelled;
  if (u === undefined) return c;
  // The error says it itself; one answered as another code or as `internal` lost its message.
  return new ContractError(
    c.code,
    c.message.includes(u.expires_at) ? c.message : `${c.message}. ${uncancelledText(u)}`,
    {
      ...c.detail,
      uncancelled: u,
    },
  );
}

function mapped(
  e: unknown,
  warn: (event: string, fields: Readonly<Record<string, string>>) => void,
  o: { readonly tenant?: string },
): ContractError {
  // The tenant's storage refused this process (02-architecture §7 «Processes, the single writer, serial writes»): of a
  // newer format than this version knows, the process is being replaced (`outdated`), and a retry,
  // on a new connection, may reach another; sealed by an import in progress, a write waits for it. Before a read not recorded: a
  // record refused for the format refuses its read as the read itself would be.
  const refused = storageRefusal(e);
  if (refused === "format_too_new") {
    warn("tenant_format_too_new", o.tenant !== undefined ? { tenant: o.tenant } : {});
    return new ContractError("unavailable", "this server is older than the tenant's storage", {
      reason: "outdated",
      retry_after: FORMAT_RETRY_AFTER,
    });
  }
  if (refused === "tenant_sealed") {
    return new ContractError("unavailable", "the tenant is being imported into", {
      reason: "importing",
    });
  }
  // A read whose record could not be written is not given (02-architecture §7 «Durability of read_log»):
  // the caller tries again, and reading again is right. Also when the record's COMMIT went
  // unanswered: the caller has nothing, and a record that may be there is harmless. Before the
  // lost connection below: an error raised over one is this, not a write's. What failed, by name
  // and code only; a connection gone is told as such, with its code.
  if (e instanceof ReadNotRecorded) {
    const gone = lostConnectionOf(e);
    if (gone !== undefined) {
      warn("tenant_connection_lost", {
        ...(o.tenant !== undefined ? { tenant: o.tenant } : {}),
        code: gone,
      });
    } else {
      const cause = e.cause;
      warn("read_not_recorded", {
        ...(cause instanceof Error ? { cause: loggedName(cause) } : {}),
        ...(typeof (cause as { code?: unknown })?.code === "string"
          ? { cause_code: (cause as { code: string }).code }
          : {}),
      });
    }
    return new ContractError("unavailable", "the read could not be recorded; try again", {
      reason: "busy",
      retry_after: READ_RETRY_AFTER,
    });
  }
  // The application-layer storage moved to its role by another process's opening after this
  // transaction's snapshot (02-architecture §8 «Application-layer storage»): the call tried again
  // finds the role.
  if (e instanceof AppStorageMoved) {
    return new ContractError("unavailable", "the tenant is busy; try again", {
      reason: "busy",
      retry_after: LOST_RETRY_AFTER,
    });
  }
  // Logged where it was thrown (the try given up), once: answered as `connection_lost` is.
  if (e instanceof RetryOnLostConnection) {
    return new ContractError("unavailable", "the tenant's connection was gone; try again", {
      reason: "busy",
      retry_after: LOST_RETRY_AFTER,
    });
  }
  // A read that met a table another process dropped, again on its second try; a removal whose
  // tables were not dropped within their wait (02-architecture §7 «A read that meets a table another connection dropped»,
  // «Dropping a table waits a bounded time»): nothing was changed, and to retry is the answer.
  const state = sqlStateIn(e);
  const gone = slotTableGone(e);
  if (gone || state === LOCK_NOT_AVAILABLE) {
    const relation = missingRelation(e);
    warn(gone ? "tenant_table_gone" : "tenant_drop_waited", {
      ...(o.tenant !== undefined ? { tenant: o.tenant } : {}),
      ...(gone && relation !== undefined ? { relation } : {}),
    });
    return new ContractError("unavailable", "the tenant is busy; try again", {
      reason: "busy",
      retry_after: LOST_RETRY_AFTER,
    });
  }
  if (deadlocked(e)) {
    warn("deadlock", o.tenant !== undefined ? { tenant: o.tenant } : {});
    return new ContractError("unavailable", "the tenant is busy; try again", {
      reason: "busy",
      retry_after: LOST_RETRY_AFTER,
    });
  }
  const lost = lostConnectionOf(e);
  if (lost !== undefined) {
    const tenant = o.tenant ?? (e instanceof LostConnectionOf ? e.tenant : undefined);
    warn("tenant_connection_lost", { ...(tenant !== undefined ? { tenant } : {}), code: lost });
    // Certainly not committed: nothing was recorded, and to retry is the answer (04-contract
    // `unavailable`). Maybe committed is not that: internal, below.
    if (lost === "connection_lost") {
      return new ContractError("unavailable", "the tenant's connection was gone; try again", {
        reason: "busy",
        retry_after: LOST_RETRY_AFTER,
      });
    }
  }
  if (isKernelError(e)) {
    const detail: Record<string, unknown> = { ...(e.detail ?? {}) };
    // The kernel's page position is the caller's `cursor`, in the message as in `param`.
    let message = e.message;
    if (detail["param"] === "position") {
      detail["param"] = "cursor";
      if (message.startsWith("position:")) message = `cursor:${message.slice("position:".length)}`;
    }
    if (e.code === "internal" && detail["reason"] === "not_implemented") {
      // Which stop, by structure only: the error's kind and the parameter path it names, with
      // every segment that is not an index or one of the contract's parameter names starred
      // (a field or table name is the caller's).
      warn("not_implemented", {
        error: loggedName(e),
        ...(typeof detail["param"] === "string" ? { param: structuralPath(detail["param"]) } : {}),
        // A stop that stands for another error (a row whose tables could not be put right, say).
        ...((e as { cause?: unknown }).cause instanceof Error
          ? { cause: loggedName((e as { cause?: unknown }).cause) }
          : {}),
      });
      return new ContractError("not_in_this_version", message, detail);
    }
    if (e.code !== "internal") return new ContractError(e.code as ErrorCode, message, detail);
  }
  // Another table not there is a defect (a name wrong in our own SQL, a table a migration did not
  // make): internal, the relation named (an internal table's name, no caller's content).
  const relation = state === TABLE_GONE ? missingRelation(e) : undefined;
  // A provider's answer the kernel cannot use: what is wrong with it, from a fixed set.
  const problem = e instanceof LinkedResolutionMalformed ? e.problem : undefined;
  return internalError(e, warn, {
    ...(relation !== undefined ? { relation } : {}),
    ...(problem !== undefined ? { linked_problem: problem } : {}),
  });
}

/**
 * `internal`, with a new incident told to `warn` by the error's name and code, never its text;
 * `more`, names of the service's own (never a caller's content), added to the line.
 */
export function internalError(
  e: unknown,
  warn: (event: string, fields: Readonly<Record<string, string>>) => void,
  more: Readonly<Record<string, string>> = {},
): ContractError {
  const incident = newIncident();
  // The error it was caused by, if any: by name and code too (an internal error raised over
  // another, e.g. a detail that could not be read for a mismatch).
  const cause = e instanceof Error ? e.cause : undefined;
  // Names from the fixed list only (./logged-errors.ts): a provider's own error names nothing here.
  warn("internal", {
    incident,
    error: loggedName(e),
    ...(isKernelError(e) ? { code: e.code } : {}),
    ...(cause instanceof Error ? { cause: loggedName(cause) } : {}),
    ...(isKernelError(cause) ? { cause_code: cause.code } : {}),
    ...more,
  });
  return new ContractError("internal", "internal error", { incident });
}
