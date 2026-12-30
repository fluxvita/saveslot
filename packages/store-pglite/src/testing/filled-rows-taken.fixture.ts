// Deleting what was written to a row a schema switch filled a constant into, which this version
// refuses (07-scope-v1 «7. Deletion», `schema_const`), let through: what does it is all there, and the
// tests of it go on running. What everyone gets is in ../delete-filled-refused.test.ts.

import { filledRowsForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeEach } from "vitest";

/** For every test of the file: call it once, at the top. */
export function takeFilledRows(): void {
  beforeEach(() => filledRowsForTests(true));
  afterEach(() => filledRowsForTests(false));
}
