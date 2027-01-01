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
import { type PriorLog, rowInputs } from "./deletion-row.ts";
import { encodeOp, type RowContext, type StoredEvent } from "./record.ts";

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

// 09 §5.9 «Which items are restated» item 1, at a cancellation: D_A (seq 20) restates the write's item over
// [11-01, 11-03); D_B (seq 30) deletes the write's contribution on f2; D_C, pending, lists D_A's
// block without giving the item again. Cancelling D_B brings the item back, and its block last
// given in the log is D_A's, which D_C lists: the cancellation restates it whatever its judgement,
// whenever D_C was confirmed, and whether D_B deletes the item or only drops it. Not when its block
// last given is one no pending deletion lists, nor when D_C takes the item away too.
function returningLog(opts: {
  dcSeq?: number;
  dbDeletes?: boolean;
  dcRestates?: boolean;
  dcLists?: boolean;
  dcDeletes?: boolean;
}): PriorLog {
  const {
    dcSeq = 40,
    dbDeletes = true,
    dcRestates = false,
    dcLists = true,
    dcDeletes = false,
  } = opts;
  const restatedByDA = {
    event: 11,
    field: "f2",
    k: 0,
    status: "applied",
    valid: { from: "2026-11-01", to: "2026-11-03" },
    deps: [],
  };
  const dc = confirmed(
    dcSeq,
    DC,
    dcRestates ? { "restated/0": { ...restatedByDA, valid: { from: "2026-11-01" } } } : {},
    dcLists ? [{ seq: 20, path: "restated/0" }] : [],
  );
  const db = confirmed(
    30,
    DB,
    {},
    dbDeletes
      ? [
          { seq: 11, path: "fields/f2/0" },
          { seq: 11, path: "span/f2/0" },
          { seq: 20, path: "restated/0" },
        ]
      : [],
  );
  const events = [confirmed(20, DA, { "restated/0": restatedByDA }, []), db, dc].sort(
    (x, y) => (x.header.seq as number) - (y.header.seq as number),
  );
  return {
    deletions: [
      { id: DA, seq: 20 as Seq, state: "pending" as const, deleted: new Set<string>() },
      {
        id: DB,
        seq: 30 as Seq,
        state: "pending" as const,
        deleted: new Set(dbDeletes ? ["11/f2"] : []),
      },
      {
        id: DC,
        seq: dcSeq as Seq,
        state: "pending" as const,
        deleted: new Set(dcDeletes ? ["11/f2"] : []),
      },
    ].sort((x, y) => x.seq - y.seq),
    events,
  };
}

/** The items the cancellation of D_B restates whatever their judgement (`returning`). */
function returningWhenCancellingDB(opts: Parameters<typeof returningLog>[0]): string[] {
  const x = rowInputs(ctx, written(), returningLog(opts), DB);
  if ("kind" in x || x.cancelling === undefined) throw new Error("not read");
  return [...x.cancelling.returning];
}

describe("an item a cancellation brings back, its block last given listed by a pending deletion (09 §5.9)", () => {
  it("restated whatever its judgement", () => {
    const x = rowInputs(ctx, written(), returningLog({}), DB);
    if ("kind" in x || x.cancelling === undefined) throw new Error("not read");
    // The listed block does not count: the item's last given block is its own, as written.
    expect((x.latest.get("11/f2") ?? []).map((b) => b.valid)).toEqual([
      [{ from: "2026-11-01", to: null }],
    ]);
    expect([...x.cancelling.returning]).toEqual(["11/f2/0"]);
  });

  it("whenever the listing deletion was confirmed: before the deletion cancelled as well", () => {
    expect(returningWhenCancellingDB({ dcSeq: 25 })).toEqual(["11/f2/0"]);
  });

  it("its block last given listed by no pending deletion: not forced", () => {
    // D_B's own list does not count: it is the deletion cancelled.
    expect(returningWhenCancellingDB({ dcLists: false })).toEqual([]);
  });

  it("its block last given a later one, not listed: not forced", () => {
    // The pending deletion gave the item again after the block it lists.
    expect(returningWhenCancellingDB({ dcRestates: true })).toEqual([]);
  });

  it("the deletion cancelled does not delete the item itself: still one to restate, if it is there after it", () => {
    // A write-back is taken away so: the deletion of the write it undoes drops it, and deletes no
    // contribution of it. An item that was there when D_C was confirmed, D_C has given again itself
    // (rule 2), so that its block last given is not the one listed; one not there after the
    // cancellation is not restated (judge/restate.ts `restatements`, rule 3).
    expect(returningWhenCancellingDB({ dbDeletes: false })).toEqual(["11/f2/0"]);
  });

  it("another pending deletion takes the item away too: it does not come back, not forced", () => {
    expect(returningWhenCancellingDB({ dcDeletes: true })).toEqual([]);
  });

  it("its block last given its own as written, listed through a dep: restated whatever its judgement", () => {
    // D_B (seq 30, cancelled) deletes the write's f2; D_C (seq 40) lists the write's interval block
    // through a dep, without giving the item again. No restatement counts: the block last given is
    // the write's own, and D_C lists it.
    const log: PriorLog = {
      deletions: [
        { id: DB, seq: 30 as Seq, state: "pending", deleted: new Set(["11/f2"]) },
        { id: DC, seq: 40 as Seq, state: "pending", deleted: new Set<string>() },
      ],
      events: [
        confirmed(30, DB, {}, [
          { seq: 11, path: "fields/f2/0" },
          { seq: 11, path: "span/f2/0" },
        ]),
        confirmed(40, DC, {}, [{ seq: 11, path: "span/f2/0" }]),
      ],
    };
    const x = rowInputs(ctx, written(), log, DB);
    if ("kind" in x || x.cancelling === undefined) throw new Error("not read");
    expect([...x.cancelling.returning]).toEqual(["11/f2/0"]);
  });
});

describe("deletions pending on other rows of the slot", () => {
  // D_A takes away a write of another row (seq 61); D_B one of this row's.
  const log = (own: boolean): PriorLog => ({
    deletions: [
      { id: DA, seq: 70 as Seq, state: "pending", deleted: new Set(["61/f2"]) },
      ...(own
        ? [{ id: DB, seq: 80 as Seq, state: "pending" as const, deleted: new Set(["11/f2"]) }]
        : []),
    ],
    events: [
      confirmed(70, DA, {}, [{ seq: 61, path: "fields/f2/0" }]),
      ...(own ? [confirmed(80, DB, {}, [{ seq: 11, path: "fields/f2/0" }])] : []),
    ],
  });
  const before = (own: boolean) => {
    const x = rowInputs(ctx, written(), log(own));
    if ("kind" in x) throw new Error("not read");
    return [...x.pendingBefore];
  };

  it("take nothing from this row, so it needs no replay for them", () => {
    expect(before(false)).toEqual([]);
  });

  it("are left out beside one pending on this row", () => {
    expect(before(true)).toEqual(["11/f2"]);
  });
});
