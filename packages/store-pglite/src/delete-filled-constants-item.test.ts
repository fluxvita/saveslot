// An open conflict on a row a schema switch filled a constant into, after two deletions on the row
// were cancelled one after the other: it shows the values the row has, as before the deletions
// (03-data-model/03-deletion.md «Cancelling a deletion and the grace period»). The first
// cancellation opens it again while the second deletion still holds the constant, so the row has no
// value there then; the second gives the constant back, which no entry of the item names.

import { pending, resolve } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import * as F from "./testing/filled-constants.fixture.ts";

const { AMOUNT, B, FILLED, T, budget, ctx, draft, drop, end, rows, say, start, text, w } = F;
F.useFilledConstants();

const lastOp = async () => Number((await rows("SELECT max(op) AS op FROM log_events"))[0]?.["op"]);
const open = async (): Promise<F.Any[]> => {
  const out: F.Any[] = [];
  for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open' ORDER BY id"))
    out.push(await pending(F.s.store, ctx(), { id } as never));
  return out;
};
const shows = (items: readonly F.Any[]) =>
  items.map(({ id, type, target, effective }) => ({ id, type, unit: target.unit, effective }));
const decide = (i: F.Any, decision: string) =>
  resolve(F.s.store, ctx(), { id: i.id, item_ver: i.item_ver, decision } as never);
/** Undoes an operation, and confirms it where it waits. */
const undo = async (op: number) => {
  await w("said back", [{ table: "budget", entity: F.entity, revert: { undo: op } }]);
  for (const i of await open()) if (i.decisions?.includes("confirm")) await decide(i, "confirm");
};

it.each([
  { unit: "*", by: "the same", actor: undefined },
  { unit: "amount", by: "the same", actor: undefined },
  { unit: "*", by: "another", actor: B },
  { unit: "amount", by: "another", actor: B },
])(
  "two deletions cancelled: the open conflict as before them; revoked by $by, the one on $unit decided",
  async ({ unit, actor }) => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("we said oneword", "2020-12-28", { amount: "1" });
    const two = await say("we said twoword", { valid_from: "2020-03-25", set: { amount: "2" } });
    const second = await lastOp();
    const three = await say("we said threeword", {
      valid_from: "2020-05-06",
      valid_to: "2020-07-26",
      set: { owner: "ann" },
    });
    const third = await lastOp();
    await draft([budget([AMOUNT, FILLED])]);
    await undo(second);
    await say(
      "we said sixword",
      { valid_from: "2020-09-11", acknowledge: ["overwrite"], set: { amount: "7" } },
      three,
    );
    await say(
      "we said sevenword",
      { intent: "revoke", valid_from: "2020-04-06", valid_to: "2020-06-26" },
      two,
      actor,
    );
    const conflicts = (await open()).filter((x) => x.decisions?.includes("take_previous"));
    const decided = conflicts.find((x) => x.target.unit.includes(unit));
    expect(conflicts.map((x) => x.target.unit)).toContainEqual([unit]);
    await decide(decided, "take_previous");
    await undo(third);
    const before = shows(await open());
    expect(before.length).toBeGreaterThan(0);
    const first = await drop("sixword");
    const last = await drop("threeword");
    await end("cancelled", first.id);
    await end("cancelled", last.id);
    expect(shows(await open())).toEqual(before);
  },
  T,
);
