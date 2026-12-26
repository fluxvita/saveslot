// What the check of interval-ends.fixture.ts and the tests share, apart from both so that the setup
// file every test loads brings in neither the kernel nor a backend.

/** Where the setup file leaves what the stores a test opens are watched into. */
export const INTERVAL_ENDS: unique symbol = Symbol.for("saveslot.test.interval-ends") as never;

/**
 * For the running test, blocks may keep days without naming what they come from; `why` says why
 * they do: it writes blocks as an earlier release did, or puts blocks of its own into the log.
 */
export function endsMayBeUnnamed(why: string): void {
  const here = (globalThis as { [INTERVAL_ENDS]?: { off?: string } })[INTERVAL_ENDS];
  if (here !== undefined) here.off = why;
}
