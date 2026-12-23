// When an open Artifact page evaluates again (docs/spec/13-web-viewer/02-sessions.md §3.1): which
// `activity` entries concern it, and when the evaluation they ask for is made.
// - 02-sessions «When an Artifact page evaluates again»: the Artifact's slot, and for `write` and
//   `resolve` the tables of the last evaluation, compared by ID; every `write` and `resolve` of
//   the slot when that evaluation gave no tables.
// - 02-sessions «Joining entries»: 2 seconds after the first entry, at least 30 seconds after the
//   last evaluation, after `retry_after` when refused with `min_interval`; entries arriving
//   meanwhile join the one evaluation, none dropped.
// - 02-sessions «In the background»: nothing evaluated in the background; back in the foreground
//   one evaluation for what arrived meanwhile, and the hourly check (12-artifacts/03-evaluation
//   §7) when the last check is more than an hour old.

import type { ActivityEntry } from "@fluxvita/saveslot-contract";

/** Whether an entry concerns an Artifact of this slot whose last evaluation read these tables. */
export function concernsArtifact(
  entry: ActivityEntry,
  slotId: string,
  tables: readonly string[] | undefined,
): boolean {
  if (entry.slot_id !== slotId) return false;
  switch (entry.kind) {
    case "schema_change":
    case "slot":
    case "deletion":
      return true;
    case "write":
    case "resolve":
      if (tables === undefined || tables.length === 0) return true;
      return entry.tables.some((t) => tables.includes(t.table_id));
    default:
      return false;
  }
}

/**
 * What an evaluation the scheduler asked for came to: made (changed or not); refused with
 * `rate_limited`, to be made after `retryAfter` seconds; failed otherwise, to be tried at the next
 * turn; or the page has nothing more to evaluate (the Artifact is gone, the session ended).
 */
export type RefreshOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "limited"; readonly retryAfter: number }
  | { readonly kind: "failed" }
  | { readonly kind: "stop" };

export interface RefreshSchedulerOptions {
  /** One evaluation with the `etag`. */
  readonly evaluate: () => Promise<RefreshOutcome>;
  readonly now?: () => number;
  readonly coalesceMs?: number;
  readonly minIntervalMs?: number;
  readonly hourlyMs?: number;
}

export const COALESCE_MS = 2_000;
export const MIN_INTERVAL_MS = 30_000;
export const HOURLY_MS = 3_600_000;

export class RefreshScheduler {
  readonly #evaluate: () => Promise<RefreshOutcome>;
  readonly #now: () => number;
  readonly #coalesceMs: number;
  readonly #minIntervalMs: number;
  readonly #hourlyMs: number;

  #slotId: string | undefined;
  #tables: readonly string[] | undefined;
  /** Entries received before the Artifact's slot was known. */
  #early: ActivityEntry[] = [];
  /** When the first entry not yet evaluated for arrived; undefined: none. */
  #pendingSince: number | undefined;
  /** When the last evaluation (or check) was sent; undefined until the first. */
  #lastEvalAt: number | undefined;
  /** Not before this: a `retry_after`. */
  #blockedUntil = 0;
  #active = false;
  #inFlight = false;
  #disposed = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(o: RefreshSchedulerOptions) {
    this.#evaluate = o.evaluate;
    this.#now = o.now ?? Date.now;
    this.#coalesceMs = o.coalesceMs ?? COALESCE_MS;
    this.#minIntervalMs = o.minIntervalMs ?? MIN_INTERVAL_MS;
    this.#hourlyMs = o.hourlyMs ?? HOURLY_MS;
  }

  /** Whether entries wait for an evaluation. */
  get pending(): boolean {
    return this.#pendingSince !== undefined;
  }

  /** The Artifact's slot and the tables of its last evaluation (kept when it was not modified). */
  setTarget(slotId: string, tables: readonly string[] | undefined): void {
    this.#slotId = slotId;
    this.#tables = tables;
    const early = this.#early;
    this.#early = [];
    if (early.length > 0) this.offer(early);
  }

  /** In the foreground, with nothing over the page: evaluations may be made. */
  setActive(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    this.#reschedule();
  }

  /** Entries from the long poll; those that concern the Artifact wait for one evaluation. */
  offer(entries: readonly ActivityEntry[]): void {
    if (this.#disposed) return;
    const slotId = this.#slotId;
    if (slotId === undefined) {
      this.#early.push(...entries);
      return;
    }
    if (entries.some((e) => concernsArtifact(e, slotId, this.#tables))) this.#mark();
  }

  /** What changed is not known (a restore, an import): evaluate again, under the same rules. */
  resync(): void {
    if (!this.#disposed) this.#mark();
  }

  /**
   * An evaluation the scheduler did not ask for: the page's own (opening, a parameter, the refresh
   * button), or another page's of the same Artifact and parameters (./evaluation-share.ts). Sent
   * at `startedAt`: entries that arrived before it are in its result.
   */
  evaluated(startedAt: number): void {
    this.#lastEvalAt = Math.max(this.#lastEvalAt ?? startedAt, startedAt);
    if (this.#pendingSince !== undefined && this.#pendingSince <= startedAt)
      this.#pendingSince = undefined;
    this.#reschedule();
  }

  /** The page's own check was refused with `rate_limited`: nothing before `untilMs`. */
  limited(untilMs: number): void {
    this.#blockedUntil = Math.max(this.#blockedUntil, untilMs);
    this.#reschedule();
  }

  dispose(): void {
    this.#disposed = true;
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #mark(): void {
    if (this.#pendingSince !== undefined) return;
    this.#pendingSince = this.#now();
    this.#reschedule();
  }

  /** When the next evaluation is due; undefined when none is. */
  #dueAt(): number | undefined {
    const last = this.#lastEvalAt;
    if (last === undefined) return undefined;
    const hourly = Math.max(last + this.#hourlyMs, this.#blockedUntil);
    if (this.#pendingSince === undefined) return hourly;
    const forEntries = Math.max(
      this.#pendingSince + this.#coalesceMs,
      last + this.#minIntervalMs,
      this.#blockedUntil,
    );
    return Math.min(forEntries, hourly);
  }

  #reschedule(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#disposed || !this.#active || this.#inFlight) return;
    const due = this.#dueAt();
    if (due === undefined) return;
    this.#timer = setTimeout(() => void this.#fire(), Math.max(0, due - this.#now()));
  }

  async #fire(): Promise<void> {
    this.#timer = undefined;
    if (this.#disposed || !this.#active || this.#inFlight) return;
    const due = this.#dueAt();
    if (due === undefined || due > this.#now()) {
      this.#reschedule();
      return;
    }
    const startedAt = this.#now();
    const since = this.#pendingSince;
    this.#pendingSince = undefined;
    this.#inFlight = true;
    let outcome: RefreshOutcome;
    try {
      outcome = await this.#evaluate();
    } catch {
      outcome = { kind: "failed" };
    } finally {
      this.#inFlight = false;
    }
    if (this.#disposed) return;
    if (outcome.kind === "stop") {
      this.dispose();
      return;
    }
    // Not made: the entries it was for wait again, together with those that arrived meanwhile,
    // unless another evaluation sent since has them.
    const keep = () => {
      if (since !== undefined && since > (this.#lastEvalAt ?? Number.NEGATIVE_INFINITY))
        this.#pendingSince = Math.min(since, this.#pendingSince ?? Number.POSITIVE_INFINITY);
    };
    if (outcome.kind === "limited") {
      keep();
      this.#blockedUntil = Math.max(this.#blockedUntil, startedAt + outcome.retryAfter * 1000);
    } else {
      if (outcome.kind === "failed") keep();
      this.#lastEvalAt = Math.max(this.#lastEvalAt ?? startedAt, startedAt);
    }
    this.#reschedule();
  }
}
