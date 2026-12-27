// A deletion written into the log and read back, three ways, on the state table: random histories
// (testing/delete-log-check.fixture.ts).

import { STATE } from "@fluxvita/saveslot-reference/testing";
import { describe } from "vitest";
import { agreesThreeWays, useStores } from "./testing/delete-log-check.fixture.ts";

useStores();

describe("state table", () => {
  agreesThreeWays(STATE, true);
});
