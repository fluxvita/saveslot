// The server's waiting long polls of `activity`, watched, for a test that must act once a long poll
// waits (run-server.ts `testing.activityWaits`), not after a pause that may be too short.

import {
  type ActivityWaiter,
  type ActivityWaitLimits,
  ActivityWaits,
} from "@fluxvita/saveslot-service";

/** No check again: a waiting activity is woken by this process's commits alone. */
export const WAIT_LIMITS: ActivityWaitLimits = {
  perConnection: 2,
  perUser: 4,
  max: 8,
  recheckMs: 0,
};

/**
 * The server's waiting long polls, with a look at when the next one starts to wait. A long poll is
 * counted once its first read has returned and found nothing (server/activity-http.ts `longPoll`):
 * its authentication and that read each took one use of the tenant and let it go, so when
 * `counted()` settles the long poll holds no use, and waits.
 */
export class WatchedWaits extends ActivityWaits {
  readonly #next: (() => void)[] = [];

  /** Settles when a long poll is next counted; called before that long poll is sent. */
  counted(): Promise<void> {
    return new Promise((resolve) => this.#next.push(resolve));
  }

  override count(w: ActivityWaiter): ReturnType<ActivityWaits["count"]> {
    const full = super.count(w);
    if (full === undefined) for (const resolve of this.#next.splice(0)) resolve();
    return full;
  }
}
