// A row or entity whose first write a deletion took, and which still reads by its later writes: the
// caller's own later write is taken back by `undo`, as on any row (04-write-and-read.md «Undoing a
// write (`undo`)»): once the deletion is over, not while it is pending. Fictional values.

import { pending, query, resolve } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Op,
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const CASES = (["state", "event", "none"] as const).flatMap((kind) =>
  (["pending", "executed"] as const).map((how) => [kind, how] as const),
);

it.each(CASES)(
  "%s table, the deletion of its first write %s: a later write is taken back once it is over",
  async (kind, how) => {
    await draft([budget([AMOUNT, text("owner", { required: true }), text("note")], kind)]);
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
    let ver = a.ver as string;
    const later = async (words: string, set: Op) => {
      const r = await w(words, [
        { table: "budget", ...target, ver, intent: "update", ...from("2026-10-10"), set },
      ]);
      ver = r.ops[0].ver;
      return r;
    };
    await later("said amount", { amount: "3", ...on("2026-10-02") });
    await later("said owner", { owner: "ann" });
    const noted = await later("said note", { note: "tea" });
    const d = await drop("said first");
    if (how === "executed") await end("executed", d.id);
    expect(await rows("SELECT 1 FROM row_origins")).toEqual([]);
    const at = async () =>
      ((await query(s.store, ctx(), { table: "budget", ...target } as never)) as Any).rows[0];
    ver = (await at()).ver;
    const back = () =>
      w("said undo", [{ table: "budget", ...target, ver, revert: { undo: noted.seq } }]);
    if (how === "pending") {
      // The row is there; a deletion in its grace period holds the undo, as it does on any row.
      await expect(back()).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target" },
      });
      await same();
      await end("cancelled", d.id);
      ver = (await at()).ver;
    }
    const op = (await back()).ops[0];
    expect(op.undo.of).toBe(noted.seq);
    // With the first write there again, a state table has a change of the note for the undo to take
    // away: high-impact, it waits for a person, as on a row nothing was ever deleted from.
    const note = [op.fields.note].flat()[0];
    const waits = kind === "state" && how === "pending";
    expect(note.result).toBe(waits ? "awaiting" : "applied");
    if (waits) {
      expect((await at()).values).toMatchObject({ note: "tea" });
      const { item_ver }: Any = await pending(s.store, ctx(), { id: note.item } as never);
      await resolve(s.store, ctx(), { id: note.item, decision: "confirm", item_ver } as never);
    }
    expect((await at()).values).toMatchObject({ amount: "3", owner: "ann", note: null });
    await same();
  },
  T,
);
