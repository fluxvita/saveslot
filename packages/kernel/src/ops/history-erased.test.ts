// The rows a preview says lose history (`history_erased`, 04-contract-types §4.7). The
// list only informs: a row the plan touches without having worked it out must not stop the deletion.

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { expect, it } from "vitest";
import { historyErasedOf } from "./deletion.ts";
import type { DeletionPlan } from "./deletion-plan.ts";

const touched = (row: string, o: number) => ({
  table: "t1",
  row,
  o: o as Seq,
  target: { table: "budget", entity: row },
});

it("lists a row touched that the plan did not work out, without a word on its values", () => {
  const known = {
    table: { id: "t1" },
    id: "e2",
    result: { outcome: "sources_changed", result: { listed: true, existsAfter: true } },
  } as unknown as DeletionPlan["rows"][number];
  expect(historyErasedOf({ rows: [known], touched: [touched("e1", 3), touched("e2", 5)] })).toEqual(
    {
      history_erased: [
        { target: { table: "budget", entity: "e1" }, from: 3 },
        { target: { table: "budget", entity: "e2" }, from: 5, values_unchanged: true },
      ],
      history_erased_total: 2,
      history_erased_tables: [{ table: "budget", count: 2 }],
    },
  );
});
