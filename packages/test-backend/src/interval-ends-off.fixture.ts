// What the check of interval-ends.fixture.ts and the tests share, apart from both so that the setup
// file every test loads brings in neither the kernel nor a backend.

/** Where the setup file leaves what the stores a test opens are watched into. */
export const INTERVAL_ENDS: unique symbol = Symbol.for("saveslot.test.interval-ends") as never;

interface Here {
  off?: string;
  report?: () => Promise<void>;
}
const here = (): Here | undefined => (globalThis as { [INTERVAL_ENDS]?: Here })[INTERVAL_ENDS];

/**
 * Makes the check of the operations so far now, not at the test's end, and lifts `endsMayBeUnnamed`:
 * for a property, one history at a time, so that a failure is printed with its seed, its path and the
 * shortest history. Nothing where the check is off.
 */
export async function checkEndsNow(): Promise<void> {
  await here()?.report?.();
}

/**
 * For the running test, blocks may keep days without naming what they come from; `why` says why
 * they do: it writes blocks as an earlier release did, or puts blocks of its own into the log.
 */
export function endsMayBeUnnamed(why: string): void {
  const h = here();
  if (h !== undefined) h.off = why;
}
