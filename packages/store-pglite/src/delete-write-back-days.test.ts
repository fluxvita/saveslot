// A decision goes back to a value over days whose limit only a deleted write stated: its
// write-back then holds from the day before still stated (03-deletion «The authoritative
// definition of reverting», step 2). Through the store: every day keeps the value it had, the
// log replays to the same tables, and cancelling the deletion puts everything back as it was.
// The judging of it is held to the reference evaluator in the kernel's replay-deletion.prop.test.ts.

import { history, pending, query } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  type Any,
  cancel,
  carryOut,
  ctx,
  holding,
  remove,
  replaysTheSame,
  requests,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

useStores();
const PART = { valid_from: "2026-02-01", valid_to: "2026-02-03" };
/** The days the case speaks of, and just outside. */
const DAYS = ["01-03", "01-10", "01-31", "02-01", "02-02", "02-03", "03-01"];

/** `word` on each of them. */
async function days(on: Any): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const day of DAYS) {
    const at = { valid_at: `2026-${day}` };
    const r: Any = await query(store(), ctx(), { table: "t", ...on, ...at } as never);
    out.push([day, r.rows[0]?.values?.word ?? null]);
  }
  return out;
}
const timeline = async (on: Any): Promise<Any[]> => {
  const r: Any = await history(store(), ctx(), { table: "t", ...on, mode: "timeline" } as never);
  return r.entries;
};

it("the write that stated the day deleted, cancelled, and deleted for good", async () => {
  const r = await row("state");
  const seen0 = r.ver();
  await r.set("quince");
  const seen = r.ver();
  const late = await r.set("medlar", { ...PART, ver: seen0, acknowledge: [] });
  const said = requests();
  await r.settle(late, "take_candidate", { candidate: 0 });
  // The same value again, not having seen the choice: a candidate over PART, repeated elsewhere.
  await r.set("quince", { ver: seen, acknowledge: [], evidence_by_field: { word: [0] } });
  // One more on the same item, whose version is read again.
  const joined = await r.set("sorbus", { valid_from: "2026-02-01", ver: seen, acknowledge: [] });
  const { id: item } = joined.pending[0];
  const open: Any = await pending(store(), ctx(), { id: item } as never);
  await r.settle({ pending: [{ id: item, item_ver: open.item_ver }] }, "take_previous");
  const before = { days: await days(r.on), timeline: await timeline(r.on) };
  const id = await remove(said);
  // The write-back given again from the first day, no longer from PART's.
  const again = await holding('"status":"applied","valid":{"from":"2026-01-04"},"value":"quince"');
  expect(again.map((x) => x.at)).toEqual([
    expect.stringMatching(/^deletion\.confirmed restated\//),
  ]);
  expect(await days(r.on)).toEqual(before.days);
  await replaysTheSame();
  await cancel(id);
  expect(await days(r.on)).toEqual(before.days);
  expect(await timeline(r.on)).toEqual(before.timeline);
  await replaysTheSame();
  await carryOut(await remove(said));
  expect(await days(r.on)).toEqual(before.days);
  expect(await holding("medlar")).toEqual([]);
  await replaysTheSame();
}, 240_000);
