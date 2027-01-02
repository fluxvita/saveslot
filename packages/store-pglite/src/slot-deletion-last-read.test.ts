// What a caller last read of a slot's rows goes with the slot (03-data-model/03-deletion «Deleting a
// whole slot»), whatever deletions in it left of a row before: one whose first write is gone, or every
// write, is in the register of first writes no longer. Every table but the log is looked through for
// the rows' IDs. Fictional values.

import {
  confirmSlotDeletion,
  flushReads,
  previewSlotDeletion,
  query,
} from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  AMOUNT,
  anchor,
  budget,
  ctx,
  draft,
  drop,
  end,
  holding,
  rows,
  s,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const CASES = (["state", "event", "none"] as const).flatMap((kind) =>
  (
    [
      ["no write", [], "executed"],
      ["the first write", ["said first"], "pending"],
      ["the first write", ["said first"], "executed"],
      ["every write", ["said first", "said amount", "said owner"], "pending"],
      ["every write", ["said first", "said amount", "said owner"], "executed"],
    ] as const
  ).map(([what, said, how]) => [kind, what, how, said] as const),
);

it.each(CASES)(
  "%s table, %s of a row deleted (%s), then the slot: its ID is left in the log alone",
  async (kind, _what, how, said) => {
    await draft([budget([AMOUNT, text("owner", { required: true })], kind)]);
    const from = (x: string) => (kind === "state" ? { valid_from: x } : {});
    const on = (x: string) => (kind === "event" ? { on: x } : {});
    const a = (
      await w("said first", [
        {
          table: "budget",
          intent: "insert",
          ...from("2026-10-01"),
          set: { amount: "1", owner: "al", ...on("2026-10-01") },
        },
      ])
    ).ops[0];
    const target = kind === "state" ? { entity: a.target.entity } : { row: a.target.row };
    const id = (target.entity ?? target.row) as string;
    const b = await w("said amount", [
      {
        table: "budget",
        ...target,
        ver: a.ver,
        intent: "update",
        ...from("2026-10-10"),
        set: { amount: "3", ...on("2026-10-02") },
      },
    ]);
    await w("said owner", [
      {
        table: "budget",
        ...target,
        ver: b.ops[0].ver,
        intent: "update",
        ...from("2026-10-15"),
        set: { owner: "ann" },
      },
    ]);
    await query(s.store, ctx(), { table: "budget", ...target } as never);
    await flushReads(s.store, { ...ctx(), trigger: "flushReads" } as never);
    expect(await rows("SELECT kind FROM last_read WHERE target = $1", [id])).toHaveLength(1);
    if (said.length > 0) {
      const d = await drop(...said);
      if (how === "executed") await end("executed", d.id);
    }
    const [slot] = await rows("SELECT id FROM slots");
    const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: slot.id });
    await confirmSlotDeletion(s.store, anchor, ctx(), {
      binding,
      handle: "dc_slot",
      immediate: true,
    } as never);
    const left = (await holding([id])).map((x) => x.split(" ")[0]);
    expect(left.filter((t) => t !== "log_events" && t !== "log_content")).toEqual([]);
  },
  T,
);
