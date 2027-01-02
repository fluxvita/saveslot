// A property's time limit held to what is left of its CI job, or of its run in a soak
// (vitest.config.ts, `setupFiles`). A job
// stopped at its timeout prints no seed; fast-check, stopped at its limit, fails the property and
// prints it ("Property interrupted after N tests", its seed and no counterexample; one that found a
// counterexample says "Property failed", with it). A file's own limit knows nothing of when in the
// job the property begins.
//
// scripts/doc-tests.ts gives the time in PROP_DEADLINE for test:prop in CI, and scripts/soak-props.ts
// for each run of a soak. Without it, or
// with one that is no time, nothing here changes: each file keeps its own limit. A limit given to
// `fc.assert` itself is not held to it either (a few properties of minutes have one).

import type fc from "fast-check";
import { beforeEach } from "vitest";

/** With less than this left (ms) a property is stopped before its first run. */
const TOO_SHORT = 20_000;

/** The limit of a property that begins at `now`: its own, or what is left until `deadline`. */
export function limitAt(own: number | undefined, deadline: number, now: number): number {
  const left = deadline - now;
  return Math.min(own ?? Number.POSITIVE_INFINITY, left < TOO_SHORT ? 0 : left);
}

/** The deadline `text` gives, in milliseconds since the epoch; undefined when it is no time. */
export function deadlineOf(text: string | undefined): number | undefined {
  return text !== undefined && /^\d{13}$/.test(text) ? Number(text) : undefined;
}

/** Holds fast-check's global limit, as it is now, to `deadline`: worked out anew at each assert. */
export function holdTo(
  check: Pick<typeof fc, "configureGlobal" | "readConfigureGlobal">,
  deadline: number,
): void {
  const { interruptAfterTimeLimit: own, ...rest } = check.readConfigureGlobal();
  check.configureGlobal({
    ...rest,
    markInterruptAsFailure: true,
    get interruptAfterTimeLimit() {
      const limit = limitAt(own, deadline, Date.now());
      if (limit !== own)
        console.log(
          `This property may take ${Math.round(limit / 1000)} s: that is what is left of the CI job, or of the soak's run, for it.`,
        );
      return limit;
    },
  });
}

const deadline = deadlineOf(process.env["PROP_DEADLINE"]);
if (deadline !== undefined) {
  const { default: check } = await import("fast-check");
  // After the file set its own limit; put back after each test, not to be held twice.
  beforeEach(({ onTestFailed }) => {
    // Printed as it fails: Vitest prints it when the whole run has ended, which a job stopped at its
    // timeout meanwhile never reaches.
    onTestFailed(({ task }) => {
      for (const e of task.result?.errors ?? []) console.log(`${task.name}: ${e.message}`);
    });
    const before = check.readConfigureGlobal();
    holdTo(check, deadline);
    return () => check.configureGlobal(before);
  });
}
