// The least interval of checks with `if_none_match` (12-artifacts/03-evaluation §7;
// 04-contract §18): the same caller, Artifact and parameters at least 30 seconds apart; denser
// ones are `rate_limited` (`min_interval`, with `retry_after`). Kept in this process: in server
// mode each process counts its own, so a caller spread over several may check a little more often.

export const MIN_INTERVAL_MS = 30_000;

export class CheckIntervals {
  readonly #last = new Map<string, number>();
  readonly #intervalMs: number;

  constructor(intervalMs = MIN_INTERVAL_MS) {
    this.#intervalMs = intervalMs;
  }

  /**
   * Takes a check of `key` at `now` (milliseconds): undefined when it may go, else the seconds
   * until it may. A check refused is not counted.
   */
  take(key: string, now: number): number | undefined {
    for (const [k, at] of this.#last) if (now - at >= this.#intervalMs) this.#last.delete(k);
    const at = this.#last.get(key);
    if (at !== undefined && now - at < this.#intervalMs)
      return Math.max(1, Math.ceil((this.#intervalMs - (now - at)) / 1000));
    this.#last.set(key, now);
    return undefined;
  }
}

/** This process's intervals, shared by its tenants' calls (keyed with the tenant). */
export const PROCESS_INTERVALS = new CheckIntervals();
