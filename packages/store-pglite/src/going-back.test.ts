// Operations that go back (`undo`, its confirmation, `take_previous`) are refused by their result
// (04-write-and-read «What write n is»): where the entity would have no day it can be read on, or a
// required field would lose its last value. Fictional data.

import { pending, policySet, query, resolve } from "@fluxvita/saveslot-kernel";
import { goBackUnaskedForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterEach, describe, expect, it } from "vitest";
import {
  A,
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  FILLED,
  type Kind,
  type Op,
  s,
  same,
  shown,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();
afterEach(() => goBackUnaskedForTests(false));

const B = text("owner", { required: true });
const NOTE = text("owner");
const DAY = /leave the entity without a value on any day/;
const FIELD = /leave a required field of the row or entity without a value/;
/** With the fields left empty, where it is that. */
const refused = (param: string, what: RegExp, fields: readonly string[] = ["amount"]) => ({
  code: "invalid_argument",
  message: expect.stringMatching(what),
  detail: {
    reason: "undo_target",
    param,
    ...(what === FIELD ? { empty_fields: fields } : {}),
  },
});

let kind: Kind;
let target: Any;
const row = async () =>
  ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
/** Its version, whether or not it has a value today. */
const verNow = async (): Promise<string> =>
  kind === "state"
    ? (
        (await query(s.store, ctx(), {
          table: "budget",
          valid_during: ["2025-01-01", null],
        } as never)) as Any
      ).rows[0]?.ver
    : (await row()).ver;
const op = (set: Op, more: Op = {}) => ({
  table: "budget",
  ...(kind === "state" && set !== undefined ? { valid_from: "2026-03-25" } : {}),
  ...(set === undefined
    ? {}
    : { set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) } }),
  ...more,
});
/** Creates the row, its version. */
const insert = async (set: Op, more: Op = {}): Promise<string> => {
  const r = await w("said one", [op(set, { intent: "insert", ...more })]);
  target = r.ops[0].target;
  return r.ops[0].ver;
};
/** Another write to it, on its version now unless given. */
const say = async (words: string, set: Op, more: Op = {}): Promise<Any> =>
  w(words, [
    op(set, {
      ...target,
      ver: await verNow(),
      intent: "correct",
      ...(kind === "event"
        ? {
            evidence_by_field: Object.fromEntries(["on", ...Object.keys(set)].map((f) => [f, [0]])),
          }
        : {}),
      ...more,
    }),
  ]);
const revoke = async (words: string, more: Op = {}): Promise<Any> =>
  w(words, [{ table: "budget", ...target, ver: await verNow(), intent: "revoke", ...more }]);
const undo = async (of: number, more: Op = {}): Promise<Any> =>
  w("said undo", [
    { table: "budget", ...target, ver: await verNow(), revert: { undo: of, ...more } },
  ]);
const detail = async (id: string): Promise<Any> => pending(s.store, ctx(), { id } as never);
const decide = async (written: Any, decision: Op): Promise<Any> => {
  expect(written.pending).toHaveLength(1);
  const { id } = written.pending[0];
  const { item_ver } = await detail(id);
  return resolve(s.store, ctx(), { id, item_ver, ...decision } as never);
};
const TAKE = { decision: "take_candidate", candidate: 0 };
const gone = async (...words: string[]) => end("executed", (await drop(...words)).id);
/** Refused, and nothing is different after it. */
const stays = async (tried: () => Promise<unknown>, error: unknown) => {
  const before = await shown();
  await expect(tried()).rejects.toMatchObject(error as never);
  expect(await shown()).toEqual(before);
  await same();
};

describe.each(["none", "event", "state"] as Kind[])("on a table of kind %s", (k) => {
  const WHAT = k === "state" ? DAY : FIELD;
  const UNDO = refused("ops/0/revert/undo", WHAT);
  /** Where the write gave the event's day too, and nothing else left does. */
  const both = k === "event" ? ["on", "amount"] : ["amount"];
  const BOTH = refused("ops/0/revert/undo", WHAT, both);
  const why = (fields: string[]) =>
    k === "state" ? { reason: "row_left_absent" } : { reason: "required_left_empty", fields };

  it(
    "the decision that gave the last value is not undone; another write is",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, NOTE], k)]);
      const ver = await insert({ amount: "a1" });
      await say("said other", { amount: "ax" });
      const two = await say("said two", { owner: "n2" });
      const taken = await decide(await say("said three", { amount: "a3" }, { ver }), TAKE);
      await gone("said one", "said other");
      await stays(() => undo(taken.write.seq), UNDO);
      await undo(two.seq);
      expect((await row()).values).toMatchObject({ amount: "a3", owner: null });
      await same();
    },
    T,
  );

  it(
    "nor the undo that wrote it back",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, NOTE], k)]);
      await insert({ amount: "a1" });
      const two = await say("said two", { amount: "a2" });
      const back = await undo(two.seq);
      const again = await undo(back.seq);
      expect((await row()).values).toMatchObject({ amount: "a2" });
      await gone("said one");
      expect((await row()).values).toMatchObject({ amount: "a2" });
      await stays(() => undo(again.seq), BOTH);
    },
    T,
  );

  it(
    "several writes fill the row: none of them leaves it without its field",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      const three = await say("said three", { owner: "b3" });
      await gone("said one");
      await stays(() => undo(two.seq), BOTH);
      await stays(
        () => undo(three.seq),
        k === "state" ? UNDO : refused("ops/0/revert/undo", FIELD, ["owner"]),
      );
      await stays(() => undo(two.seq, { include_later: true }), BOTH);
    },
    T,
  );

  it(
    "a decision whose field has an earlier value is undone, though it made the creation whole",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      const ver = await insert({ amount: "a1", owner: "b1" });
      await say("said two", { owner: "b2" });
      const taken = await decide(
        await say("said three", { amount: "a3", owner: "b3" }, { ver }),
        TAKE,
      );
      await gone("said one");
      await undo(taken.write.seq);
      expect((await row()).values).toMatchObject({ amount: "a3", owner: "b2" });
      await same();
    },
    T,
  );

  it(
    "while the deletion is pending no undo is accepted; cancelled, it can be sent again",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      await say("said three", { owner: "b3" });
      const held = await drop("said one");
      await expect(undo(two.seq)).rejects.toMatchObject({
        detail: { reason: "pending_deletion_target" },
      });
      await end("cancelled", held.id);
      await undo(two.seq);
      expect((await row()).values).toMatchObject({ amount: "a1", owner: "b3" });
      await same();
    },
    T,
  );

  it(
    "a waiting undo nobody can confirm: a connection is told so, not to ask the user",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await policySet(s.store, ctx(), {
        slot: "home",
        undo_revoke_others: "user_confirms",
      } as never);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      await say("said three", { owner: "b3" });
      await row();
      const asked = { table: "budget", ...target, ver: await verNow(), revert: { undo: two.seq } };
      const { id } = (await w("said undo", [asked], A)).pending[0];
      const confirm = async (actor?: string) =>
        resolve(s.store, ctx(actor), {
          id,
          item_ver: (await detail(id)).item_ver,
          decision: "confirm",
        } as never);
      await expect(confirm(A)).rejects.toMatchObject({ code: "insufficient_scope" });
      await gone("said one");
      expect(await detail(id)).toMatchObject({
        decisions: ["reject"],
        decisions_refused: [{ decision: "confirm", ...why(both) }],
      });
      await stays(() => confirm(A), refused("decision", WHAT, both));
      await stays(() => confirm(), refused("decision", WHAT, both));
    },
    T,
  );

  it(
    "the ops of a request in turn: a new value given first lets the undo through, one given after does not",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      await say("said three", { owner: "b3" });
      await gone("said one");
      const { ver } = await row();
      const give = op(
        { amount: "a4" },
        {
          ...target,
          ver,
          intent: "correct",
          ...(k === "event" ? { evidence_by_field: { on: [0], amount: [0] } } : {}),
        },
      );
      const back = { table: "budget", ...target, ver, revert: { undo: two.seq } };
      await stays(() => w("said both", [back, give]), BOTH);
      if (k === "event") {
        // The day is the one it has, so it is only corroborated: none is left without the undone write.
        await stays(
          () => w("said both", [give, back]),
          refused("ops/1/revert/undo", FIELD, ["on"]),
        );
        Object.assign(give["set"] as Op, { on: "2026-05-06" });
      }
      await w("said both", [give, back]);
      expect((await row()).values).toMatchObject({ amount: "a4", owner: "b3" });
      await same();
    },
    T,
  );

  it(
    "an undo that waited: its confirmation is refused, and the item says why",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      const later = await say("said later", { amount: "a4" });
      await say("said three", { owner: "b3" });
      // Taking a later write back with it waits for the user.
      const waits = await undo(two.seq, { include_later: true });
      await gone("said one");
      const { id } = waits.pending[0];
      expect(await detail(id)).toMatchObject({
        decisions: ["reject"],
        decisions_refused: [{ decision: "confirm", ...why(both) }],
        // What it would take back is still told.
        impact: { reverted: expect.arrayContaining([expect.objectContaining({ seq: later.seq })]) },
      });
      await stays(() => decide(waits, { decision: "confirm" }), refused("decision", WHAT, both));
      await decide(waits, { decision: "reject" });
      await same();
    },
    T,
  );

  it(
    "take_previous, its merge base deleted: refused, and the other decisions stay",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, NOTE], k)]);
      const ver = await insert({ amount: "a1" });
      const two = await say("said two", { amount: "a2" });
      const three = await say("said three", { amount: "a3" }, { ver });
      const { id } = three.pending[0];
      expect(await detail(id)).not.toHaveProperty("decisions_refused");
      await gone("said one");
      expect(await detail(id)).toMatchObject({
        decisions: ["keep_effective", "take_candidate"],
        decisions_refused: [{ decision: "take_previous", ...why(["amount"]) }],
        reverted_by_previous: [{ seq: two.seq }],
      });
      await stays(() => decide(three, { decision: "take_previous" }), refused("decision", WHAT));
      await decide(three, TAKE);
      expect((await row()).values).toMatchObject({ amount: "a3" });
      await same();
    },
    T,
  );

  it(
    "a field made required later is left empty, as by a deletion",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, NOTE], k)]);
      await insert({ amount: "a1" });
      const two = await say("said two", { owner: "n2" });
      await draft([budget([AMOUNT, FILLED], k)]);
      await undo(two.seq);
      expect((await row()).values).toMatchObject({ amount: "a1", owner: null });
      await same();
    },
    T,
  );

  it(
    "an undo that brings a revoke back is not refused for it",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, NOTE], k)]);
      await insert({ amount: "a1" });
      const { ver } = await row();
      const off = await revoke("said off");
      const on = await w("said on", [
        { table: "budget", ...target, ver, revert: { undo: off.seq } },
      ]);
      expect(await shown()).toHaveLength(1);
      const back = await undo(on.seq);
      if (back.pending.length > 0) await decide(back, { decision: "confirm" });
      expect(await shown()).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "carried out before this was asked: replayed as recorded",
    async () => {
      kind = k;
      await draft([budget([AMOUNT, B], k)]);
      await insert({ amount: "a1", owner: "b1" });
      const two = await say("said two", { amount: "a2" });
      await say("said three", { owner: "b3" });
      await gone("said one");
      goBackUnaskedForTests(true);
      await undo(two.seq);
      goBackUnaskedForTests(false);
      await same();
    },
    T,
  );
});

describe("on a state table", () => {
  const ABSENT = refused("ops/0/revert/undo", DAY);

  it(
    "the candidate's block erased by the deletion: the decision is still not undone",
    async () => {
      kind = "state";
      await draft([budget([AMOUNT, NOTE])]);
      await insert({ amount: "a1" });
      const z = await say("said end", { amount: "az" }, { valid_from: "2026-08-10" });
      const { ver } = z.ops[0];
      await say("said other", { amount: "ax" });
      const three = await say("said three", { amount: "a3", owner: "n3" }, { ver });
      const taken = await decide(three, TAKE);
      await gone("said one", "said end", "said other");
      await stays(() => undo(taken.write.seq), ABSENT);
    },
    T,
  );

  it(
    "the days left are all under a revoke: refused, with no deletion",
    async () => {
      kind = "state";
      await draft([budget([AMOUNT, NOTE])]);
      await insert({ amount: "a1" }, { valid_from: "2026-06-01" });
      const two = await say(
        "said two",
        { amount: "a2" },
        { valid_from: "2026-01-01", valid_to: "2026-06-01" },
      );
      await revoke("said off", { valid_from: "2026-06-01" });
      expect(await shown()).toEqual(["2026-01-01..2026-06-01 a2 null"]);
      await stays(() => undo(two.seq), ABSENT);
    },
    T,
  );

  it(
    "a day is left: a stretch without a value is an ordinary result",
    async () => {
      kind = "state";
      await draft([budget([AMOUNT, NOTE])]);
      await insert({ amount: "a1" }, { valid_from: "2026-06-01" });
      const two = await say(
        "said two",
        { amount: "a2" },
        { valid_from: "2026-01-01", valid_to: "2026-06-01" },
      );
      // It takes days of the entity away, so it waits; confirming it is not refused.
      await decide(await undo(two.seq), { decision: "confirm" });
      expect(await shown()).toEqual(["2026-06-01.. a1 null"]);
      await same();
    },
    T,
  );

  it(
    "the first days taken, the others under a revoke only this brings back: not refused",
    async () => {
      kind = "state";
      await draft([budget([AMOUNT, NOTE])]);
      await insert({ amount: "a1" }, { valid_from: "2026-06-01" });
      const off = await revoke("said off", { valid_from: "2026-06-01" });
      const all = await revoke("said off again", {
        ver: off.ops[0].ver,
        valid_from: "2026-01-01",
      });
      await say("said two", { amount: "a2" }, { ver: all.ops[0].ver, valid_from: "2026-01-01" });
      expect((await shown()).length).toBeGreaterThan(0);
      // It takes the value back with the second revoke, so the first is what holds from June.
      const back = await undo(all.seq, { include_later: true });
      await decide(back, { decision: "confirm" });
      expect(await shown()).toEqual([]);
      await same();
    },
    T,
  );

  it(
    "take_previous where the days left are all under a revoke: the entity is then a revoked one",
    async () => {
      kind = "state";
      await draft([budget([AMOUNT, NOTE])]);
      const ver = await insert({ amount: "a1" }, { valid_from: "2026-06-01" });
      const span = { valid_from: "2026-01-01", valid_to: "2026-06-01" };
      await say("said two", { amount: "a2" }, span);
      const three = await say("said three", { amount: "a3" }, { ver, ...span });
      const { id } = three.pending[0];
      const off = await revoke("said off", { valid_from: "2026-06-01" });
      expect(await shown()).toEqual(["2026-01-01..2026-06-01 a2 null"]);
      // The days in conflict had no value before it.
      expect(await detail(id)).not.toHaveProperty("decisions_refused");
      await decide(three, { decision: "take_previous" });
      expect(await shown()).toEqual([]);
      await same();
      await w("said on", [
        { table: "budget", ...target, ver: off.ops[0].ver, revert: { undo: off.seq } },
      ]);
      expect(await shown()).toEqual(["2026-06-01.. a1 null"]);
      await same();
    },
    T,
  );

  it(
    "a table with no required field: the entity's last day is kept too",
    async () => {
      kind = "state";
      await draft([budget([text("amount"), NOTE])]);
      await insert({ amount: "a1" }, { valid_from: "2026-06-01" });
      // A clearing gives a day a value (05-time «Intervals without a value»).
      const two = await say(
        "said two",
        { owner: null },
        { valid_from: "2026-01-01", valid_to: "2026-06-01" },
      );
      await revoke("said off", { valid_from: "2026-06-01" });
      expect(await shown()).toHaveLength(1);
      await stays(() => undo(two.seq), ABSENT);
    },
    T,
  );
});

it(
  "an event keeps its day: the write that gives it is not undone, whatever else it changed",
  async () => {
    kind = "event";
    await draft([budget([AMOUNT, NOTE], "event")]);
    await insert({ amount: "a1" });
    const two = await say("said two", { owner: "n2" });
    await say("said three", { amount: "a3" });
    await gone("said one");
    await stays(() => undo(two.seq), refused("ops/0/revert/undo", FIELD, ["on"]));
    expect((await row()).values).toMatchObject({ amount: "a3", owner: "n2", on: "2026-05-05" });
  },
  T,
);

describe.each(["none", "event"] as Kind[])("with no field required, kind %s", (k) => {
  it(
    "the row stands with every field empty, through a deletion and its cancellation",
    async () => {
      kind = k;
      const time = k === "event" ? { on: "2026-05-05" } : {};
      await draft([budget([text("amount"), NOTE], k)]);
      const r = await w("said one", [
        { table: "budget", intent: "insert", set: { amount: "a1", ...time } },
      ]);
      target = r.ops[0].target;
      await say("said none", { amount: null });
      const two = await say("said two", { owner: "n2" });
      await undo(two.seq);
      expect(await shown()).toHaveLength(1);
      await same();
      const held = await drop("said two");
      await same();
      await end("cancelled", held.id);
      await same();
      expect(await shown()).toHaveLength(1);
    },
    T,
  );
});

it.each(["none", "event", "state"] as Kind[])(
  "a conflict item opens where the row's log is damaged, kind %s: what would be refused is left out",
  async (k) => {
    kind = k;
    await draft([budget([AMOUNT, NOTE], k)]);
    const ver = await insert({ amount: "a1" });
    await say("said two", { amount: "a2" });
    const three = await say("said three", { amount: "a3" }, { ver });
    await s.store.write(async (tx) => {
      await tx.query(
        `DELETE FROM log_content WHERE path = 'target'
         AND seq = (SELECT min(seq) FROM log_events WHERE type = 'write.base')`,
      );
    });
    const shownItem = await detail(three.pending[0].id);
    expect(shownItem).toMatchObject({ status: "open" });
    expect(shownItem.decisions).toContain("take_previous");
    expect(shownItem).not.toHaveProperty("decisions_refused");
  },
  T,
);
