// A deletion that leaves a row as it was gives it no version, where a schema switch filled a constant
// into a field it never had: the empty cell the switch left open under the constant says nothing
// (03-deletion «The version table when a deletion is executed»), so settling the row anew from the log
// must not take the confirmation as what closed it. Fictional values.

import { query } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  end,
  FILLED,
  preview,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const NOTE = text("note");

for (const how of ["executed", "cancelled"] as const) {
  for (const optionalAgain of [false, true]) {
    it(
      `a deletion of a value written over, ${how}${optionalAgain ? ", the field made optional again" : ""}`,
      async () => {
        const optional = [budget([AMOUNT, text("owner"), NOTE], "none")];
        const read = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft(optional);
        const made = await w("the row", [
          { table: "budget", intent: "insert", set: { amount: "100" } },
        ]);
        const row = made.ops[0].target.row;
        for (const note of ["first", "second"])
          await w(`the ${note} note`, [
            { table: "budget", intent: "update", row, ver: (await read()).ver, set: { note } },
          ]);
        await draft([budget([AMOUNT, FILLED, NOTE], "none")]);
        if (optionalAgain) await draft(optional);
        const before = await read();
        expect(before.values).toMatchObject({ owner: "unset", note: "second" });
        await same();

        const d = await confirm(await preview("the first note"));
        expect(await read()).toMatchObject({ ver: before.ver, values: before.values });
        await same();
        await end(how, d.deletion.id);
        expect((await read()).values).toEqual(before.values);
        if (how === "cancelled") expect((await read()).ver).toBe(before.ver);
        await same();
      },
      T,
    );
  }
}
