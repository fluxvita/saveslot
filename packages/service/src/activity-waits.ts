// The waiting long polls of `activity` in this process (05-surfaces section 14, "Positions and long
// polling of `activity`"): who waits, who a commit wakes, the bounds on how many wait, the check
// again for commits made in other processes, and the stop. The surfaces run the loop (read, wait,
// read again); this keeps the waiters.

import { type AppendedHead, hasSlotIdShape, type Visibility } from "@fluxvita/saveslot-kernel";
import type { Principal } from "./auth.ts";

/** The bounds (06-cli 4.1, the `SAVESLOT_ACTIVITY_*` settings). */
export interface ActivityWaitLimits {
  /** At most this many waits a connection. */
  readonly perConnection: number;
  /** At most this many for the user's sessions together. */
  readonly perUser: number;
  /** At most this many a tenant; connections together take this less `perUser`. */
  readonly max: number;
  /** Every how many milliseconds a wait checks again (0: never; the local mode's). */
  readonly recheckMs: number;
}

/** The local mode's (05-surfaces section 14): fixed, with no check again. */
export const LOCAL_ACTIVITY_WAIT_LIMITS: ActivityWaitLimits = {
  perConnection: 2,
  perUser: 4,
  max: 8,
  recheckMs: 0,
};

/** The server mode's defaults (06-cli 4.1). */
export const ACTIVITY_WAIT_DEFAULTS: ActivityWaitLimits = {
  perConnection: 2,
  perUser: 4,
  max: 8,
  recheckMs: 2_000,
};

/** What a waiter can be woken for: its principal, what it sees and its call's filters. */
export interface ActivityWaiterOf {
  readonly tenant: string;
  readonly kind: "user" | "connection";
  readonly actor: string;
  readonly visibility: Visibility;
  /** `slot` when given as an ID; a name matches every slot it sees (woken more, never less). */
  readonly slot?: string;
  /** `exclude_actor`, `self` resolved to the caller. */
  readonly excludeActor?: string;
  readonly includePrincipals: boolean;
}

/** What a call waits on, from its principal and its parameters. */
export function waiterOf(
  tenant: string,
  who: Principal,
  params: Record<string, unknown>,
): ActivityWaiterOf {
  const slot = params["slot"];
  const exclude = params["exclude_actor"];
  return {
    tenant,
    kind: who.kind,
    actor: who.actor,
    visibility: who.visibility,
    // A slot by its ID; a name, one of the shape `sl_…` included, matches every slot the caller
    // sees (woken more, never less).
    ...(typeof slot === "string" && hasSlotIdShape(slot) ? { slot } : {}),
    ...(typeof exclude === "string"
      ? { excludeActor: exclude === "self" ? who.actor : exclude }
      : {}),
    includePrincipals: params["include_principals"] === true,
  };
}

/** Why a wait ended. */
export type WaitEnd = "woken" | "recheck" | "timeout" | "closed" | "stopping";

/** Why a waiter could not be counted: a bound full (429 `rate_limited`, `busy`). */
export type WaitRefusal = "connection" | "user" | "connections" | "tenant";

/** The deletion heads that wake a slot's readers whatever their `exclude_actor` (section 14). */
const ANY_ACTOR = new Set(["deletion.confirmed", "deletion.cancelled"]);

/** Whether `head` could be an entry for `w`, as section 14 says whom a commit wakes. */
export function wakes(head: AppendedHead, w: ActivityWaiterOf): boolean {
  // A principal's own events (its range changed, revoked): that connection's waiters.
  if (head.principal !== undefined && head.principal === w.actor) return true;
  if (head.slot === null) return w.kind === "user" && w.includePrincipals;
  // A whole slot's deletion carried out: the user session only (contract section 10, "Deletion").
  if (head.whole_slot === true && w.kind !== "user") return false;
  if (w.visibility.kind === "scoped" && !w.visibility.slots.some((s) => s.slot === head.slot))
    return false;
  if (w.slot !== undefined && w.slot !== head.slot) return false;
  if (w.excludeActor !== undefined && w.excludeActor === head.actor && !ANY_ACTOR.has(head.type))
    return false;
  return true;
}

/** One waiting call, from before its first read to its answer. */
export class ActivityWaiter {
  readonly of: ActivityWaiterOf;
  /** Counted toward the bounds: from when its first read found nothing. */
  counted = false;
  #wake: (() => void) | undefined;
  #pending = false;
  readonly #waits: ActivityWaits;

  constructor(waits: ActivityWaits, of: ActivityWaiterOf) {
    this.#waits = waits;
    this.of = of;
  }

  /** Woken by a commit (kept when it came between two waits: a read then misses nothing). */
  wake(): void {
    if (this.#wake !== undefined) this.#wake();
    else this.#pending = true;
  }

  /**
   * Waits until woken, the next check again, `untilMs` (a `Date.now()`), `closed` or the stop;
   * returns why it ended. A wake that came since the last wait ends it at once.
   */
  async wait(untilMs: number, closed: Promise<void>): Promise<WaitEnd> {
    if (this.#waits.stopping) return "stopping";
    if (this.#pending) {
      this.#pending = false;
      return "woken";
    }
    const left = untilMs - this.#waits.now();
    if (left <= 0) return "timeout";
    const recheck = this.#waits.limits.recheckMs;
    const timers: ReturnType<typeof setTimeout>[] = [];
    try {
      return await new Promise<WaitEnd>((resolve) => {
        this.#wake = () => resolve("woken");
        this.#waits.onStop(this, () => resolve("stopping"));
        void closed.then(() => resolve("closed"));
        if (recheck > 0 && recheck < left)
          timers.push(setTimeout(() => resolve("recheck"), recheck));
        else timers.push(setTimeout(() => resolve("timeout"), left));
      });
    } finally {
      this.#wake = undefined;
      this.#waits.onStop(this, undefined);
      for (const t of timers) clearTimeout(t);
    }
  }

  /** Leaves the registry (its answer sent, or the call ended). */
  end(): void {
    this.#waits.remove(this);
  }
}

/** A process's waiters, by tenant. */
export class ActivityWaits {
  readonly limits: ActivityWaitLimits;
  readonly now: () => number;
  readonly #byTenant = new Map<string, Set<ActivityWaiter>>();
  readonly #stoppers = new Map<ActivityWaiter, () => void>();
  #stopping = false;

  constructor(limits: ActivityWaitLimits, o: { readonly now?: () => number } = {}) {
    this.limits = limits;
    this.now = o.now ?? Date.now;
  }

  /** The service has started to stop: every wait ends, and `wait_ms` counts as 0 from now. */
  get stopping(): boolean {
    return this.#stopping;
  }

  /** The calls waiting to be woken at this moment: nothing is done for them until then. */
  get parked(): number {
    return this.#stoppers.size;
  }

  stop(): void {
    this.#stopping = true;
    for (const fn of [...this.#stoppers.values()]) fn();
  }

  /** Registers a call before its first read (counted toward no bound yet). */
  register(of: ActivityWaiterOf): ActivityWaiter {
    const w = new ActivityWaiter(this, of);
    const set = this.#byTenant.get(of.tenant) ?? new Set<ActivityWaiter>();
    this.#byTenant.set(of.tenant, set);
    set.add(w);
    return w;
  }

  /** Counts `w` toward the bounds, or says which is full (then it is not counted). */
  count(w: ActivityWaiter): WaitRefusal | undefined {
    if (w.counted) return undefined;
    const counted = [...(this.#byTenant.get(w.of.tenant) ?? [])].filter((x) => x.counted);
    const { perConnection, perUser, max } = this.limits;
    if (counted.length >= max) return "tenant";
    if (w.of.kind === "user") {
      if (counted.filter((x) => x.of.kind === "user").length >= perUser) return "user";
    } else {
      if (counted.filter((x) => x.of.actor === w.of.actor).length >= perConnection)
        return "connection";
      if (counted.filter((x) => x.of.kind === "connection").length >= max - perUser)
        return "connections";
    }
    w.counted = true;
    return undefined;
  }

  remove(w: ActivityWaiter): void {
    const set = this.#byTenant.get(w.of.tenant);
    set?.delete(w);
    if (set?.size === 0) this.#byTenant.delete(w.of.tenant);
    this.#stoppers.delete(w);
  }

  /** @internal What ends `w`'s wait at the stop (`undefined`: none any longer). */
  onStop(w: ActivityWaiter, fn: (() => void) | undefined): void {
    if (fn === undefined) this.#stoppers.delete(w);
    else this.#stoppers.set(w, fn);
  }

  /** A commit appended `heads` to `tenant`'s log: wakes the waiters one of them could match. */
  appended(tenant: string, heads: readonly AppendedHead[]): void {
    for (const w of this.#byTenant.get(tenant) ?? [])
      if (heads.some((h) => wakes(h, w.of))) w.wake();
  }

  /** Wakes every waiter of `tenant` (an import done, its connections disabled). */
  wakeTenant(tenant: string): void {
    for (const w of this.#byTenant.get(tenant) ?? []) w.wake();
  }
}
