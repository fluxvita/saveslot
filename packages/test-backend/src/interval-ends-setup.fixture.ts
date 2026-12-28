// Turns the check of interval-ends.fixture.ts on for the tests of store-pglite (vitest.config.ts,
// `setupFiles`): the stores `testBackend` opens there are watched, and a test in which an operation
// left an end of a stretch of days without its source fails, with the block and the end. On in every
// run, on either backend; SAVESLOT_TEST_INTERVAL_ENDS=off turns it off, to time a run without it.
// A process a test starts is not watched.

import { afterAll, afterEach, expect } from "vitest";
import type { Findings, UnnamedEnd } from "./interval-ends.fixture.ts";
import { INTERVAL_ENDS } from "./interval-ends-off.fixture.ts";

function onFromEnv(): boolean {
  const v = process.env["SAVESLOT_TEST_INTERVAL_ENDS"];
  if (v === undefined || v === "" || v === "on") return true;
  if (v === "off") return false;
  throw new Error(`SAVESLOT_TEST_INTERVAL_ENDS must be "on" or "off", not "${v}"`);
}

const said = (x: UnnamedEnd) =>
  x.unlisted
    ? `${x.path} of ${x.type} #${x.seq} keeps ${x.end}, and is not a kind of block the check knows (KINDS, interval-ends.fixture.ts)`
    : `${x.path} of ${x.type} #${x.seq} keeps ${x.end}, which nothing its deps name stated: ${JSON.stringify(x.body)}`;

if (onFromEnv() && /\/packages\/store-pglite\//.test(expect.getState().testPath ?? "")) {
  const here: Findings & { off?: string; report?: () => Promise<void> } = {
    found: [],
    running: new Set(),
  };
  (globalThis as { [INTERVAL_ENDS]?: typeof here })[INTERVAL_ENDS] = here;
  const report = async () => {
    const checks = [...here.running];
    here.running.clear();
    const failed = (await Promise.allSettled(checks)).find((r) => r.status === "rejected");
    const found = here.found.splice(0);
    const { off } = here;
    delete here.off;
    if (failed !== undefined) throw failed.reason;
    if (off === undefined && found.length > 0) {
      throw new Error(
        `${found.length} end(s) of a stretch of days without their source (09-event-format §3.5):\n${found.slice(0, 5).map(said).join("\n")}`,
      );
    }
  };
  here.report = report;
  afterEach(report);
  afterAll(report);
}
