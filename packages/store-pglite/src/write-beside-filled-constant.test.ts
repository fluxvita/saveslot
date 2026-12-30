// A row whose creating write a pending deletion takes, and which a constant a schema switch filled in
// still gives a value: it is not gone, and a request to it is judged as usual (03-deletion.md
// «Cancelling a deletion and the grace period»). One of its writes ends at a day of the deleted
// source, so its interval as written is among the blocks the deletion lists. Fictional values.

import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  budget,
  draft,
  drop,
  end,
  entity,
  finish,
  holding,
  type Op,
  rows,
  same,
  say,
  seenNow,
  shown,
  start,
  T,
  text,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const OWNER = text("owner");
const NOTE = text("note", { required: true, backfill: { const: "unset" } });

/** The row, its creating write under a pending deletion; the operation of the write that stays. */
const besidePending = async () => {
  await draft([budget([AMOUNT, OWNER, text("note")])]);
  await start("we said secretword", "2026-10-01", { amount: "1" });
  await say("we said away", {
    intent: "revoke",
    valid_from: "2026-11-03",
    valid_to: "2026-11-07",
  });
  await draft([budget([AMOUNT, OWNER, NOTE])]);
  await say("we said owner", { valid_from: "2026-10-15", set: { owner: "ann" } });
  const [{ op }] = await rows("SELECT max(op) AS op FROM log_events");
  const before = await shown();
  const d = await drop("secretword");
  await same();
  // It still reads, by the constant alone.
  expect(await shown()).not.toEqual([]);
  return { id: d.id, op: Number(op), before };
};

/** Each request, and what becomes of it by one who had last seen the row before the deletion. */
const REQUESTS: readonly (readonly [string, Op, "applied" | "candidate"])[] = [
  ["a write of a field", { valid_from: "2026-12-10", set: { amount: "2" } }, "candidate"],
  ["a write of another", { valid_from: "2026-12-10", set: { owner: "ben" } }, "applied"],
  ["a revoke", { intent: "revoke", valid_from: "2026-12-10" }, "candidate"],
];

describe("a row a constant alone still gives a value, its deletion pending", () => {
  it.each(
    REQUESTS.flatMap(([what, op, before]) => [
      [what, "since", op, "applied"] as const,
      [what, "before", op, before] as const,
    ]),
  )(
    "%s, the row last seen %s the deletion, is judged; the deletion is carried out, not cancelled",
    async (_, when, op, result) => {
      const { id } = await besidePending();
      const was = await shown();
      const seen = when === "since" ? await seenNow() : ver;
      const r = await w("we said later", [
        { table: "budget", entity, ver: seen, intent: "update", ...op },
      ]);
      expect(Object.values(r.ops[0].fields as Record<string, Op[]>).flat()).toMatchObject([
        { result },
      ]);
      const open = await rows(
        "SELECT type FROM pending_items WHERE state = 'open' AND target_row = $1",
        [entity],
      );
      if (result === "applied") {
        expect(await shown()).not.toEqual(was);
        expect(open).toEqual([]);
      } else {
        // What it saw went with the deletion: a conflict, for someone to decide.
        expect(await shown()).toEqual(was);
        expect(open).toEqual([{ type: "conflict" }]);
      }
      await same();
      // 07-scope-v1 «Cancellations in this version».
      await expect(end("cancelled", id)).rejects.toMatchObject({
        detail: { reason: "not_implemented", kind: "ops_after_deletion" },
      });
      await finish("executed", id, ["secretword", "2026-10-01"]);
    },
    T,
  );

  // 04-contract: a write on a row a pending deletion affects is not undone before that is over.
  it(
    "an undo is refused for the pending deletion, as on any row it affects",
    async () => {
      const { id, op } = await besidePending();
      await expect(
        w("we said back", [{ table: "budget", entity, revert: { undo: op } }]),
      ).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target" },
      });
      await finish("executed", id, ["secretword", "2026-10-01"]);
    },
    T,
  );
});

it(
  "with nothing written meanwhile, cancelling gives the row back as it was",
  async () => {
    const { id, before } = await besidePending();
    await end("cancelled", id);
    expect(await shown()).toEqual(before);
    expect(await holding(["secretword"])).not.toEqual([]);
    await same();
  },
  T,
);
