// The blocks of a pending item, and a revert's, as releases before 0.5.1 wrote them: naming the
// items they speak of and not what their ends come from (09-event-format §3.5). Shared by the tests
// of what a deletion makes of such blocks.

import { removalOwnDepsOnlyForTests } from "@fluxvita/saveslot-kernel/testing";
import { endsMayBeUnnamed } from "../../../test-backend/src/interval-ends-off.fixture.ts";

/** From here on in this test, with `old`, such blocks are written as before 0.5.1. */
export function removalBlocksAsBefore(old: boolean): void {
  removalOwnDepsOnlyForTests(old);
  if (old)
    endsMayBeUnnamed("blocks as releases before 0.5.1 wrote them, their ends' sources left out");
}
