// A deletion written into the log and read back, three ways, on the event table: random histories
// (testing/delete-log-check.fixture.ts).

import { EVENT } from "@fluxvita/saveslot-reference/testing";
import { describe } from "vitest";
import { agreesThreeWays, useStores } from "./testing/delete-log-check.fixture.ts";

useStores();

describe("event table", () => {
  agreesThreeWays(EVENT, false);
});
