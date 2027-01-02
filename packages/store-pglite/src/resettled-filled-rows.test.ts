// `values.resettled` on a row of a table without time or of an event table a schema switch filled a
// constant into, and a deletion on it afterwards: as resettled-filled-state.test.ts. Each case
// cancels the deletion and then carries one out of the same. Fictional values.

import { it } from "vitest";
import { T, useFilledConstants } from "./testing/filled-constants.fixture.ts";
import {
  deleted,
  filledAndSettled,
  GONE,
  LISTED,
  SHAPES,
} from "./testing/resettled-filled.fixture.ts";

useFilledConstants();

it.each(
  (["none", "event"] as const).flatMap((kind) =>
    SHAPES.flatMap((shape) =>
      LISTED.flatMap((fields) => GONE.map((gone) => [kind, shape, fields, gone] as const)),
    ),
  ),
)(
  "a table of kind %s, the owner %s, %j settled again, what was '%s' deleted",
  async (kind, shape, fields, gone) => {
    await filledAndSettled(kind, shape, fields);
    await deleted(gone, "cancelled", "executed");
  },
  T,
);
