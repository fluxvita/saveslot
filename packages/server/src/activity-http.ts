// `activity` over HTTP (05-surfaces section 14, "Positions and long polling of `activity`"): its
// query string, and the long poll: read, wait without holding the tenant, read again.

import {
  type ActivityWaiterOf,
  type ActivityWaits,
  ContractError,
  type Principal,
} from "@fluxvita/saveslot-service";

type Obj = Record<string, unknown>;

/** A slot ID's shape (04-contract-types: `sl_` and 16 Crockford base32 characters). */
const SLOT_ID = /^sl_[0-9A-HJKMNP-TV-Z]{16}$/;
const POSITION = /^(0|[1-9][0-9]{0,15}):(0|[1-9][0-9]{0,8})$/;
const INTEGER = /^(0|[1-9][0-9]{0,8})$/;

const malformed = (param: string) =>
  new ContractError("invalid_argument", `${param} is not of its form`, {
    reason: "malformed",
    param,
  });

/** A position in the query string: `<seq>:<restore_count>`, or for `after` `end`. */
function positionOf(v: unknown, param: string): unknown {
  if (v === "end" && param === "after") return v;
  const m = typeof v === "string" ? POSITION.exec(v) : null;
  if (m === null) throw malformed(param);
  return { seq: Number(m[1]), restore_count: Number(m[2]) };
}

/**
 * The operation's parameters from the query string of `GET /v1/activity` (`feed`) or of
 * `GET /v1/slots/{slot}/activity/tables` (`tables`, its slot from the path). The mode is the route's:
 * a `mode` in the query is refused.
 */
export function activityParams(q: Obj, mode: "feed" | "tables", slot?: string): Obj {
  if (Object.hasOwn(q, "mode")) throw malformed("mode");
  const out: Obj = Object.create(null) as Obj;
  for (const [k, v] of Object.entries(q)) {
    out[k] =
      k === "after" || k === "before"
        ? positionOf(v, k)
        : (k === "limit" || k === "wait_ms") && typeof v === "string" && INTEGER.test(v)
          ? Number(v)
          : k === "include_principals" && (v === "true" || v === "false")
            ? v === "true"
            : v;
  }
  out["mode"] = mode;
  if (slot !== undefined) out["slot"] = slot;
  return out;
}

/** The milliseconds a call asks to wait (0 when it does not, or names no number). */
export function waitMsOf(params: Obj): number {
  const v = params["wait_ms"];
  return typeof v === "number" && v > 0 ? v : 0;
}

/** What a call waits on, from its principal and parameters. */
export function waiterOf(tenant: string, who: Principal, params: Obj): ActivityWaiterOf {
  const slot = params["slot"];
  const exclude = params["exclude_actor"];
  return {
    tenant,
    kind: who.kind,
    actor: who.actor,
    visibility: who.visibility,
    // A slot by its ID; a name matches every slot the caller sees (woken more, never less).
    ...(typeof slot === "string" && SLOT_ID.test(slot) ? { slot } : {}),
    ...(typeof exclude === "string"
      ? { excludeActor: exclude === "self" ? who.actor : exclude }
      : {}),
    includePrincipals: params["include_principals"] === true,
  };
}

/** Whether a page is one a long poll answers at once: an entry, or more to read. */
const answers = (page: unknown): boolean => {
  const p = page as { entries?: unknown[]; has_more?: boolean } | undefined;
  return (p?.entries?.length ?? 0) > 0 || p?.has_more === true;
};

/** A read the long poll makes, each with its own authentication and use of the tenant. */
export interface ActivityRead {
  /** The first read: the request's caller, authenticated and counted already. */
  first(): Promise<unknown>;
  /**
   * A read after a wake-up or at the timeout, made as a new request: authentication first (an
   * error of it ends the wait), then the read, on from `after` (the page before's
   * `next_position`: `end` stands for the end at the first read, 04-contract section 10). `busy`
   * when no use of the tenant can be taken.
   */
  again(after: unknown): Promise<unknown | "busy">;
  /** Lets the request's hold on its tenant go for the wait. */
  release(): void;
}

/**
 * The long poll of a `feed` with `wait_ms` above 0 (05-surfaces section 14): the page to answer.
 * Registered before its first read; counted toward the bounds only once that read finds nothing
 * (429 `busy` at a bound full); waits holding no use; reads again when woken or at the check
 * again; at the timeout, one last read if a use can be taken, else the last page read. The client
 * gone or the service stopping: the last page read, at once.
 */
export async function longPoll(o: {
  readonly waits: ActivityWaits;
  readonly of: ActivityWaiterOf;
  readonly waitMs: number;
  readonly read: ActivityRead;
  /** Settles when the client has gone. */
  readonly closed: Promise<void>;
}): Promise<unknown> {
  const w = o.waits.register(o.of);
  try {
    let last = await o.read.first();
    if (answers(last) || o.waits.stopping) return last;
    const full = o.waits.count(w);
    if (full !== undefined) {
      throw new ContractError("rate_limited", "the waiting long polls are at their bound", {
        reason: "busy",
        retry_after: 1,
      });
    }
    o.read.release();
    const until = o.waits.now() + o.waitMs;
    for (;;) {
      const end = await w.wait(until, o.closed);
      if (end === "closed" || end === "stopping") return last;
      const page = await o.read.again((last as { next_position?: unknown }).next_position);
      if (page === "busy") {
        if (end === "timeout") return last;
        continue;
      }
      last = page;
      if (answers(last) || end === "timeout") return last;
    }
  } finally {
    w.end();
  }
}
