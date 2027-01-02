// A write without a `ver`, by a caller who read the row, wrote it again, and whose later write is
// inside what a deletion, confirmed by another and carried out, erased: what that write saw is not
// guessed, the caller reads first (04-contract.md «Fallback»). So too where the deletion took the row's first
// write, and later writes still give it. Fictional values.

import { confirmDeletion, previewDeletion, query } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  A,
  AMOUNT,
  type Any,
  anchor,
  budget,
  ctx,
  draft,
  end,
  type Op,
  s,
  same,
  source,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

it.each(
  (["state", "event", "none"] as const).flatMap((kind) =>
    (["said first", "said amount"] as const).map((words) => [kind, words] as const),
  ),
)(
  "%s table, what was '%s' deleted: read first",
  async (kind, words) => {
    const state = kind === "state";
    const from = (x: string) => (state ? { valid_from: x } : {});
    const on = (x: string) => (kind === "event" ? { on: x } : {});
    await draft([budget([AMOUNT, text("owner", { required: true })], kind)]);
    const say = async (said: string, op: Op) =>
      (await w(said, [{ table: "budget", intent: "update", ...op }])).ops[0];
    const first = await say("said first", {
      intent: "insert",
      ...from("2026-10-01"),
      ...(state ? { valid_to: "2026-12-20" } : {}),
      set: { amount: "1", owner: "al", ...on("2026-10-01") },
    });
    const at = state ? { entity: first.target.entity } : { row: first.target.row };
    const read = async () =>
      ((await query(s.store, ctx(), { table: "budget", ...at } as never)) as Any).rows[0];
    const amount = await say("said amount", {
      ...at,
      ver: first.ver,
      ...from("2026-10-10"),
      set: { amount: "3", ...on("2026-10-02") },
    });
    await read();
    await say("said owner", {
      ...at,
      ver: amount.ver,
      ...from("2026-10-15"),
      set: { owner: "ann" },
    });
    const p: Any = await previewDeletion(s.store, { sources: [await source(words)] } as never);
    const d: Any = await confirmDeletion(s.store, anchor, ctx(A), {
      binding: p.binding,
      handle: "dc_1",
    } as never);
    await end("executed", d.deletion.id);
    const again = { ...at, ...from("2026-10-16"), set: { owner: "ben" } };
    await expect(say("said again", again)).rejects.toMatchObject({
      code: "read_first",
      detail: { reason: "no_read", target: "row" },
    });
    await read();
    await same();
  },
  T,
);
