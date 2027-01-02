// An `undo` that waits for confirmation, whose target a deletion makes the first creation meanwhile
// (04-write-and-read «What write n is»): its confirmation is refused, by the function that refuses
// the `undo` itself, and its item says so and stays open. One confirmed before this was checked is
// replayed as recorded, with a way back for the values. Fictional data.

import { pending, policySet, query, resolve } from "@fluxvita/saveslot-kernel";
import { confirmFirstCreationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  A,
  AMOUNT,
  type Any,
  B,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Kind,
  type Op,
  rows,
  s,
  same,
  shown,
  T,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();
afterEach(() => confirmFirstCreationForTests(false));

const REFUSED = { code: "invalid_argument", detail: { reason: "undo_target", param: "decision" } };

describe.each(["none", "event", "state"] as Kind[])("on a table of kind %s", (kind) => {
  let target: Any;
  let item: string;
  let corrected: number;
  const all = async (): Promise<Any[]> =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows;
  /** The one row's amount as it reads now; none where the entity is not there. */
  const amount = async () => {
    const at = await shown();
    expect(at.length).toBeLessThanOrEqual(1);
    return at[0]?.split(" ").at(-2);
  };
  const op = (value: string, more: Op) => ({
    table: "budget",
    ...(kind === "state" ? { valid_from: "2026-03-25" } : {}),
    set: { amount: value, ...(kind === "event" ? { on: "2026-05-05" } : {}) },
    ...more,
  });
  const detail = async (actor?: string) =>
    (await pending(s.store, ctx(actor), { id: item } as never)) as Any;
  const decide = async (decision: string, actor?: string) =>
    (await resolve(s.store, ctx(actor), {
      id: item,
      item_ver: (await detail()).item_ver,
      decision,
    } as never)) as Any;

  /** S1 creates the row, S3 corrects it, and another connection's undo of S3's write waits. */
  beforeEach(async () => {
    await draft([budget([AMOUNT], kind)]);
    await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" } as never);
    const first = await w("said one", [op("a1", { intent: "insert" })]);
    target = first.ops[0].target;
    const second = await w("said three", [
      op("a3", {
        ...target,
        ver: first.ops[0].ver,
        intent: "correct",
        ...(kind === "event" ? { evidence_by_field: { on: [0], amount: [0] } } : {}),
      }),
    ]);
    corrected = second.seq;
    await all();
    const undo = await w(
      "said undo",
      [{ table: "budget", ...target, ver: second.ops[0].ver, revert: { undo: corrected } }],
      A,
    );
    item = undo.pending[0].id;
  }, T);

  it(
    "confirmed while the creation is another write: carried out",
    async () => {
      expect(await detail()).toMatchObject({ decisions: ["confirm", "reject"] });
      expect(await detail()).not.toHaveProperty("decisions_refused");
      await expect(decide("confirm", A)).rejects.toMatchObject({ code: "insufficient_scope" });
      await decide("confirm");
      expect(await amount()).toBe("a1");
    },
    T,
  );

  it(
    "the deletion pending: blocked as any item; cancelled, it can be confirmed again",
    async () => {
      const d = await drop("said one");
      const held = await detail();
      expect(held).toMatchObject({ decisions: [], blocked: { reason: "pending_deletion" } });
      expect(held).not.toHaveProperty("decisions_refused");
      await expect(decide("confirm")).rejects.toMatchObject({
        detail: { reason: "pending_deletion_target" },
      });
      await end("cancelled", d.id);
      expect(await detail()).not.toHaveProperty("decisions_refused");
      await decide("confirm");
      expect(await amount()).toBe("a1");
      await same();
    },
    T,
  );

  it(
    "the deletion carried out: refused and said so, and it can be rejected",
    async () => {
      await end("executed", (await drop("said one")).id);
      for (const actor of [undefined, A]) {
        const x = await detail(actor);
        expect(x).toMatchObject({
          status: "open",
          decisions: ["reject"],
          decisions_refused: [{ decision: "confirm", reason: "first_creation" }],
        });
        expect(x).not.toHaveProperty("user_session_only");
      }
      const events = () => rows("SELECT seq FROM log_events ORDER BY seq");
      const before = await events();
      // A connection is not sent to the user for it (the policy here): the user cannot either.
      for (const actor of [undefined, A, B])
        await expect(decide("confirm", actor)).rejects.toMatchObject(REFUSED);
      expect(await events()).toEqual(before);
      // The `undo` asked for now is refused the same.
      await expect(
        w("said again", [
          { table: "budget", ...target, ver: (await all())[0].ver, revert: { undo: corrected } },
        ]),
      ).rejects.toMatchObject({ code: "invalid_argument", detail: { reason: "undo_target" } });
      expect((await detail()).status).toBe("open");
      expect(await amount()).toBe("a3");
      await same();
      await decide("reject");
      expect(await amount()).toBe("a3");
      await same();
    },
    T,
  );

  it(
    "confirmed before this was checked: replayed as recorded, and the way back",
    async () => {
      await end("executed", (await drop("said one")).id);
      const ver = (await all())[0].ver;
      confirmFirstCreationForTests(true);
      const done = await decide("confirm");
      confirmFirstCreationForTests(false);
      expect(await amount()).toBe(kind === "state" ? undefined : "null");
      await same();
      const back = () =>
        w("said back", [{ table: "budget", ...target, ver, revert: { undo: done.write.seq } }]);
      if (kind === "state") {
        // The entity is not there any more: recorded anew, as another.
        await expect(back()).rejects.toMatchObject({ code: "not_found" });
        await w("said anew", [op("a3", { intent: "insert" })]);
      } else await back();
      expect(await amount()).toBe("a3");
      await same();
    },
    T,
  );
});
