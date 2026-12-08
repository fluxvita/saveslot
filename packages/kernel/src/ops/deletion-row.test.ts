// Rule 4's first exception at a cancellation (09 §5.9 `deletion.cancelled`): an index only the
// cancelled deletion gave is not restated as dropped when another pending deletion already
// restated it so, unless a third pending deletion lists that block: the listed block is cleared
// when that deletion is carried out, so it cannot keep the number, and the cancellation restates
// the index as dropped itself.
//
// Tested here on `rowInputs` with hand-written deletion events, not through the store: the shape
// needs a deletion that lists another deletion's restatement as dropped of an index a third one
// gave, and neither the operations nor the generators of the property tests reach it (a pending
// deletion lists a restatement only of an item absent at its confirmation, which these histories
// do not give as dropped). The events are as the spec gives them; what they say about the row is
// not judged here, only which blocks count.

import type {
  BizPoint,
  EntityId,
  FieldId,
  ItemId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { replay } from "../judge/judge.ts";
import type { JudgeInput, TableShape } from "../judge/model.ts";
import { onlyCancelledGave } from "../judge/restate.ts";
import { encodeOp, type RowContext, type StoredEvent } from "../write/record.ts";
import { type PriorLog, rowInputs } from "./deletion-row.ts";

const HASH = "a".repeat(64);
const ENTITY = `e_${"7".repeat(26)}` as EntityId;
const ITEM = `pi_${"8".repeat(16)}` as ItemId;
const DA = `pi_${"1".repeat(16)}`;
const DB = `pi_${"2".repeat(16)}`;
const DC = `pi_${"3".repeat(16)}`;
const CTX = {
  now: "2026-11-10T05:02:11.000Z",
  today: "2026-11-10",
  ruleset_version: 1,
  policy_version: 1,
};

const SHAPE: TableShape = {
  kind: "state",
  fields: ["f2"],
  valued: ["f2"],
  required: ["f2"],
  groups: [],
};
const ctx: RowContext = {
  table: "t1" as TableId,
  target: { entity: ENTITY },
  shape: SHAPE,
  granularity: "date",
};

/** The row's one write (op 10, its `write.base` at seq 11): f2 from 11-01, item k 0. */
function written(): StoredEvent[] {
  const input: JudgeInput = {
    kind: "write",
    op: 10,
    index: 0,
    event: 11,
    ruleset: 1,
    policy: 1,
    seen: 9,
    seenExplicit: false,
    valid: { from: { mode: "given", value: "2026-11-01" as BizPoint }, to: { mode: "open" } },
    now: "2026-11-05" as BizPoint,
    fields: { f2: { value: "1" } } as Partial<Record<FieldId, { value: string }>>,
  };
  const [j] = replay(SHAPE, [input]).judgements;
  if (j === undefined) throw new Error("no judgement");
  const enc = encodeOp(ctx, input, j, {
    intent: "insert",
    created: true,
    sv: 1,
    sources: [10],
    explicit: [],
    raw: { f2: "1" },
    restoreCount: 0,
    conflictItems: [],
    awaitingItem: ITEM,
    versions: { ruleset: 1, policy: 1 },
  });
  if (enc.base === undefined) throw new Error("no write.base");
  return [{ header: { type: "write.base", seq: 11 as Seq, op: 10 as never }, blocks: enc.base }];
}

/** A `deletion.confirmed` with its own restatements and list of positions. */
function confirmed(
  seq: number,
  id: string,
  restated: Record<string, unknown>,
  positions: { seq: number; path: string }[],
): StoredEvent {
  return {
    header: { type: "deletion.confirmed", seq: seq as Seq, op: seq as never },
    blocks: {
      ctx: CTX,
      target: {
        deletion: id,
        kind: "privacy",
        due_at: "2026-11-11T05:02:11.000Z",
        sources: [10],
        origin: "request",
      },
      positions: [...positions, { seq, path: "summary" }],
      summary: { hash: HASH },
      ...restated,
    },
  };
}

// D_A (seq 20) gives item k 1 of the write an interval: an index the write did not have. D_B
// (seq 30) restates that index as dropped. D_C (seq 40), when `listing`, lists D_B's block.
function log(listing: boolean): PriorLog {
  const events = [
    confirmed(
      20,
      DA,
      {
        "restated/0": {
          event: 11,
          field: "f2",
          k: 1,
          status: "applied",
          valid: { from: "2026-11-05" },
          deps: [],
        },
      },
      [],
    ),
    confirmed(30, DB, { "restated/0": { event: 11, field: "f2", k: 1, status: "dropped" } }, []),
    confirmed(40, DC, {}, listing ? [{ seq: 30, path: "restated/0" }] : []),
  ];
  return {
    deletions: [DA, DB, DC].map((id, i) => ({
      id,
      seq: (20 + 10 * i) as Seq,
      state: "pending" as const,
      deleted: new Set<string>(),
    })),
    events,
  };
}

/** The blocks of item k 1 of f2 the cancellation of D_A counts, rule 4's marks laid over. */
function cancellingDA(listing: boolean) {
  const x = rowInputs(ctx, written(), log(listing), DA);
  if ("kind" in x || x.cancelling === undefined) throw new Error("not read");
  const counted = (x.latest.get("11/f2") ?? []).filter((b) => b.k === 1);
  const laid = (onlyCancelledGave(x.latest, x.cancelling.cancelledGave).get("11/f2") ?? []).filter(
    (b) => b.k === 1,
  );
  return { counted, laid };
}

describe("rule 4's first exception at a cancellation (09 §5.9)", () => {
  it("another pending deletion's dropped keeps the number: the cancellation does not say it", () => {
    const { counted, laid } = cancellingDA(false);
    expect(counted).toMatchObject([{ k: 1, status: "dropped" }]);
    expect(laid).toHaveLength(1);
    expect(laid[0]?.unsaid).toBeUndefined();
  });

  it("that dropped listed by a third pending deletion does not count: the cancellation says it", () => {
    const { counted, laid } = cancellingDA(true);
    expect(counted).toEqual([]);
    expect(laid).toMatchObject([{ k: 1, status: "dropped", unsaid: true }]);
  });
});
