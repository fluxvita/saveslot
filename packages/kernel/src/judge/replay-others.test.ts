// `other_writer` in a deletion's replay (decision record undo-of-another-writer-by-policy.md §4):
// the replay's own part, given who wrote each operation and which proposals are a connection's
// under `user_confirms` (`ReplayOthers`). The write and deletion paths are covered through a
// store (store-pglite undo-revoke-others-deletion.test.ts).

import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT as EVENT_SCHEMA } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import { contributionKey, type ReplayOthers, replayDeletion } from "./replay-deletion.ts";
import { judged } from "./scenarios.fixture.ts";

const A = "ci_a";
const B = "ci_b";
const USER = "u_1";

describe("a revoke a no-op when written that the replay puts in effect (revoke_noop_other_writer)", () => {
  // #10 f2=9 (S3); #20 (seen 0) f2=1 (S2): a candidate against #10; #23 (seen 12) revokes the row
  // (awaiting, recorded with its referrers); #25 confirms it, the row revoked; #33 revokes again:
  // a no-op when written. Deleting #10's f2: #20 takes effect, #23 (having seen a version before
  // #20) is a candidate against it, the confirmation writes nothing, and the row is not revoked
  // where #33 falls: #33 takes effect in the replay, and would remove #20's value.
  const ops = [
    { kind: "write", op: 10, event: 11, seen: 0, fields: { f2: { value: "9", sources: ["S3"] } } },
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 0,
      fields: { f2: { value: "1", sources: ["S2"] } },
      acknowledge: ["overwrite"],
    },
    { kind: "revoke", op: 23, event: 24, seen: 12, referenced: true },
    { kind: "confirm", op: 25, event: 26, target: 24 },
    { kind: "revoke", op: 33, event: 34, seen: 32, referenced: true },
  ] as unknown as Op[];
  const gone = new Set([contributionKey(11, "f2")]);
  const setup = () => {
    const { table, steps } = judged(EVENT_SCHEMA, ops, []);
    const records = steps.map((x) => x.judgement.record);
    expect(records[4]?.kind === "revoke" && records[4].items).toEqual([]);
    // Not referred to: `revoke_noop_now_effective` does not come first.
    return { table: { ...table, referable: false }, records };
  };
  const others = (writerOf20: string, confirms = [34]): ReplayOthers => ({
    confirms: new Set(confirms),
    actorOf: new Map([
      [10, B],
      [20, writerOf20],
      [23, USER],
      [25, USER],
      [33, A],
    ]),
    referenced: new Set(),
  });
  const caught = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return e;
    }
    return undefined;
  };

  it("A's, under user_confirms, removing B's value: refused, naming the revoke", () => {
    const { table, records } = setup();
    expect(
      caught(() =>
        replayDeletion(
          table,
          records,
          gone,
          [],
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          others(B),
        ),
      ),
    ).toMatchObject({
      reason: "not_implemented",
      detail: { kind: "revoke_noop_other_writer", op: 33 },
    });
  });

  it("removing only A's own value: takes effect at its own number", () => {
    const { table, records } = setup();
    const r = replayDeletion(
      table,
      records,
      gone,
      [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      others(A),
    );
    expect(r.state.revoked({ upTo: 33 as never })).toBe(true);
  });

  it("not a connection's under user_confirms, or no ReplayOthers given: takes effect, as before the key", () => {
    const { table, records } = setup();
    for (const o of [others(B, []), undefined]) {
      const r = replayDeletion(
        table,
        records,
        gone,
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        o,
      );
      expect(r.state.revoked({ upTo: 33 as never })).toBe(true);
    }
  });
});
