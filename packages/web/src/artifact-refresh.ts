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
  /**
   * The slot's writes that did not concern the Artifact by the tables of its last evaluation: each
   * table, and when it was last written. The next evaluation may read other tables (another
   * revision), and is not to miss a write that arrived after it was sent.
   */
  readonly #others = new Map<string, number>();
  /** When the first and the last entry not yet evaluated for arrived; undefined: none. */
  #pending: { readonly since: number; readonly last: number } | undefined;
  /** When the last evaluation was sent, made or not: the 30 seconds and the hour run from it. */
  #lastSentAt: number | undefined;
  /** When the last evaluation that was made was sent: entries that arrived before are in it. */
  #coveredTo = Number.NEGATIVE_INFINITY;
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
    return this.#pending !== undefined;
  }

  /** Whether an evaluation the scheduler asked for is being made. */
  get evaluating(): boolean {
    return this.#inFlight;
  }

  /** The Artifact's slot and the tables of its last evaluation (kept when it was not modified). */
  setTarget(slotId: string, tables: readonly string[] | undefined): void {
    if (slotId !== this.#slotId) this.#others.clear();
    this.#slotId = slotId;
    this.#tables = tables;
    for (const [table, at] of this.#others)
      if (tables === undefined || tables.length === 0 || tables.includes(table)) {
        this.#others.delete(table);
        this.#mark(at);
      }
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
    for (const e of entries)
      if (concernsArtifact(e, slotId, this.#tables)) this.#mark();
      else if (e.slot_id === slotId)
        for (const t of e.tables) this.#others.set(t.table_id, this.#now());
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
    this.#sent(startedAt);
    this.#covered(startedAt);
    this.#reschedule();
  }

  /**
   * The page's own evaluation, sent at `startedAt`, was not made, and nothing else will make it: it
   * is due again, under the same rules.
   */
  failed(startedAt: number): void {
    if (this.#disposed) return;
    this.#sent(startedAt);
    this.#mark();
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

  #mark(at = this.#now()): void {
    const p = this.#pending;
    this.#pending = { since: Math.min(p?.since ?? at, at), last: Math.max(p?.last ?? at, at) };
    if (p === undefined) this.#reschedule();
  }

  #waiting() {
    return this.#pending;
  }

  #sent(at: number): void {
    this.#lastSentAt = Math.max(this.#lastSentAt ?? at, at);
  }

  /** An evaluation sent at `at` was made: only entries that arrived since still wait. */
  #covered(at: number): void {
    this.#coveredTo = Math.max(this.#coveredTo, at);
    for (const [table, when] of this.#others)
      if (when < this.#coveredTo) this.#others.delete(table);
    if (this.#pending !== undefined && this.#pending.last < this.#coveredTo)
      this.#pending = undefined;
  }

  /** When the next evaluation is due; undefined when none is. */
  #dueAt(): number | undefined {
    const last = this.#lastSentAt;
    if (last === undefined) return undefined;
    const hourly = Math.max(last + this.#hourlyMs, this.#blockedUntil);
    if (this.#pending === undefined) return hourly;
    const forEntries = Math.max(
      this.#pending.since + this.#coalesceMs,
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
    const asked = this.#pending;
    this.#pending = undefined;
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
    if (outcome.kind === "done") {
      this.#sent(startedAt);
      this.#covered(startedAt);
    } else {
      // Not made: the entries it was for wait again, together with those that arrived meanwhile,
      // unless another evaluation, sent after them, has been made.
      const meanwhile = this.#waiting();
      if (asked !== undefined && asked.last >= this.#coveredTo)
        this.#pending = { since: asked.since, last: Math.max(asked.last, meanwhile?.last ?? 0) };
      if (outcome.kind === "limited")
        this.#blockedUntil = Math.max(this.#blockedUntil, startedAt + outcome.retryAfter * 1000);
      else this.#sent(startedAt);
    }
    this.#reschedule();
  }
}
