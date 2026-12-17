// The back-off of what the host tries again after a failure or a clean-up not done (02-architecture
// §7 «Physical erasure on time», §8 «The upgrade mechanism»): a minute first, doubled each time, an hour at most. A kernel
// constant, so every host waits alike; the host keeps the time, the kernel reads no clock (K7).

/** The first wait. */
export const RETRY_FIRST_MS = 60_000;
/** The longest wait. */
export const RETRY_MAX_MS = 3_600_000;

/** The wait after `previous` (null: the first). */
export function nextRetryDelay(previous: number | null): number {
  return previous === null ? RETRY_FIRST_MS : Math.min(previous * 2, RETRY_MAX_MS);
}
