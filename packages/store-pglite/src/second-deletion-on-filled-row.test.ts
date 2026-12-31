// A second deletion on a row a schema switch filled a constant into, once one was carried out on it:
// refused for that, by name, as on any row, whether it is confirmed after or cancelled after
// (03-data-model/03-deletion.md). Fictional values.

import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  budget,
  draft,
  drop,
  end,
  FILLED,
  finish,
  preview,
  say,
  seenNow,
  shown,
  start,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const NOTE = text("note");
const REFUSED = { detail: { reason: "not_implemented", kind: "executed_deletion_on_row" } };

describe("a deletion was carried out on a row a constant was filled into", () => {
  /**
   * A deletion carried out on another entity, then the constant filled in, so that the row is read
   * as of the switch. The note of 11-05 ended where that of 11-10 begins: with the latter deleted it
   * is given again, and its own days are cleared once that is carried out.
   */
  const written = async () => {
    await draft([budget([AMOUNT, text("owner"), NOTE])]);
    await w("another budget is 7", [
      { table: "budget", intent: "insert", valid_from: "2026-11-01", set: { amount: "7" } },
    ]);
    await start("the budget is 100", "2026-11-01", { amount: "100" });
    await say("a note on the tenth", { valid_from: "2026-11-10", set: { note: "tenth" } });
    await say("a note on the fifth", { valid_from: "2026-11-05", set: { note: "fifth" } });
    await finish("executed", (await drop("another budget is 7")).id);
    await draft([budget([AMOUNT, FILLED, NOTE])]);
    return (await drop("a note on the tenth")).id;
  };

  it("a second one is refused by name", { timeout: T }, async () => {
    await end("executed", await written());
    const before = [await shown(), await seenNow()];
    for (const words of ["the budget is 100", "a note on the fifth"])
      await expect(preview(words)).rejects.toMatchObject(REFUSED);
    expect([await shown(), await seenNow()]).toEqual(before);
  });

  it("cancelling one confirmed before is refused by name", { timeout: T }, async () => {
    const first = await written();
    const second = await drop("a note on the fifth");
    await end("executed", first);
    await expect(end("cancelled", second.id)).rejects.toMatchObject(REFUSED);
  });
});
